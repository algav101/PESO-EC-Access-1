export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { randomInt } from "crypto";
import type { AttendanceRecord } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canRecordMasterlistAttendance } from "@/lib/permissions";
import { getPhilippineTime, ATTENDANCE_SLOT_LABELS } from "@/lib/utils";
import { ATTENDANCE_FIELDS, writeAttendanceSlot, type AttendanceSlot } from "@/lib/attendance-slot-write";
import { getMasterlistAttendanceRange, MASTERLIST_ATTENDANCE_RANGES, WHOLE_DAY_RANGE_LABEL } from "@/lib/masterlist-attendance-time";

class BulkAttendanceError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const dailySlots: AttendanceSlot[] = ["MORNING_IN", "MORNING_OUT", "AFTERNOON_IN", "AFTERNOON_OUT"];

// Work backwards so an existing OUT can constrain a missing IN. Then sample
// forwards so every newly assigned time also respects the preceding punch.
function planMissingTimes(workDate: string, record: AttendanceRecord | undefined, enforceDuration: boolean) {
  const bounds = dailySlots.map((slot) => {
    const saved = record?.[ATTENDANCE_FIELDS[slot]]?.getTime();
    const { start, end } = getMasterlistAttendanceRange(workDate, slot, true);
    return { slot, saved, min: saved ?? start.getTime(), max: saved ?? end.getTime() };
  });
  const gapBefore = (index: number) => enforceDuration && index % 2 === 1 ? 3 * 60 * 60 * 1000 : 1;
  for (let i = bounds.length - 2; i >= 0; i--) {
    bounds[i].max = Math.min(bounds[i].max, bounds[i + 1].max - gapBefore(i + 1));
  }
  const times: Partial<Record<AttendanceSlot, Date>> = {};
  let previous = -Infinity;
  for (const [i, bound] of bounds.entries()) {
    const min = Math.max(bound.min, previous + gapBefore(i));
    if (min > bound.max) return null;
    previous = bound.saved ?? randomInt(min, bound.max + 1);
    if (bound.saved === undefined) times[bound.slot] = new Date(previous);
  }
  return times;
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const user = await getCurrentUser();
  if (!user || !canRecordMasterlistAttendance(user)) return NextResponse.json({ error: "Only Domain Master, PESO Admin and PESO Staff can record attendance from the masterlist." }, { status: 403 });
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new BulkAttendanceError("Invalid attendance request.");
    if (!Array.isArray(body.programBeneficiaryIds) || !body.programBeneficiaryIds.length || body.programBeneficiaryIds.length > 2000
      || body.programBeneficiaryIds.some((id: unknown) => typeof id !== "string" || !id.trim())) throw new BulkAttendanceError("Select between 1 and 2,000 valid beneficiaries.");
    const ids = [...new Set(body.programBeneficiaryIds as string[])];
    if (typeof body.workDayId !== "string" || !body.workDayId || typeof body.targetDate !== "string") throw new BulkAttendanceError("Choose an attendance day and date.");
    const automatic = body.shiftMode === "AUTO_DAY";
    const wholeDay = automatic || body.shiftMode === "WHOLE_DAY";
    if (!wholeDay && (typeof body.shiftMode !== "string" || !Object.prototype.hasOwnProperty.call(ATTENDANCE_FIELDS, body.shiftMode))) throw new BulkAttendanceError("Choose an attendance shift or Whole Day.");
    if (body.remarks !== undefined && (typeof body.remarks !== "string" || body.remarks.length > 1000)) throw new BulkAttendanceError("Remarks must be at most 1,000 characters.");
    const slots: AttendanceSlot[] = wholeDay ? dailySlots : [body.shiftMode];
    const now = getPhilippineTime().now;
    const result = await prisma.$transaction(async (tx) => {
      // Serialize against roster imports and start-date edits for this program.
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${params.id}, 0)) AS locked`;
      if (!lock?.locked) throw new BulkAttendanceError("Another program update is running. Retry after it finishes.", 409);
      const program = await tx.program.findUnique({ where: { id: params.id }, include: {
        workDays: { where: { id: body.workDayId } },
        tupadWorkPrograms: { include: { items: { orderBy: [{ dayNumber: "asc" }, { orderIndex: "asc" }] } } },
      } });
      if (!program) throw new BulkAttendanceError("Program not found.", 404);
      if (program.status !== "ACTIVE") throw new BulkAttendanceError("Attendance can only be recorded for an active program.", 409);
      const day = program.workDays[0];
      if (!day || day.status === "CANCELLED") throw new BulkAttendanceError("The selected attendance day is unavailable in this program.", 409);
      if (automatic && (day.dayNumber < 1 || day.dayNumber > 10)) throw new BulkAttendanceError("Automatic attendance covers Day 1 through Day 10 only.");
      if (day.workDate !== body.targetDate) throw new BulkAttendanceError("Work schedule changed. Reopen Attendance and choose the updated day.", 409);
      const people = await tx.programBeneficiary.findMany({ where: { programId: params.id, id: { in: ids } }, include: {
        beneficiary: { select: { fullName: true, barangay: true, sitio: true } },
        orientationAttendance: { where: { programId: params.id, status: "PRESENT" }, select: { id: true }, take: 1 },
        attendanceRecords: { where: { programId: params.id, workDayId: day.id }, take: 1 },
      } });
      if (people.length !== ids.length) throw new BulkAttendanceError("Some selected beneficiaries are missing or belong to another program. Refresh the masterlist and select again.", 409);
      const bypassSetting = await tx.systemSetting.findFirst({ where: { key: { in: ["bypass_three_hour_rule", "BYPASS_3_HOUR_RULE"] } } });
      const enforceDuration = ["enforce_3hr", "true_enforce"].includes(bypassSetting?.value || "");
      const results = people.map((pb) => {
        const existing = pb.attendanceRecords[0];
        let reason = "";
        if (!["ACTIVE", "ENROLLED", "FLAGGED_FOR_REPLACEMENT"].includes(pb.participationStatus)) reason = "Inactive or replaced beneficiary.";
        else if (pb.originalBeneficiary && !pb.orientationAttendance.length) reason = "Orientation attendance must be verified first.";
        else if (existing && existing.attendanceDate !== day.workDate) reason = "Existing attendance belongs to the previous schedule date; review it first.";
        else if (automatic && existing?.status === "ABSENT") reason = "Already marked absent.";
        else if (!automatic && slots.some((slot) => existing?.[ATTENDANCE_FIELDS[slot]])) reason = wholeDay
          ? "Attendance already exists for this day. Use an individual shift to add a missing time."
          : "This attendance shift is already recorded; the original timestamp was kept.";
        const complete = automatic && slots.every((slot) => existing?.[ATTENDANCE_FIELDS[slot]]);
        return { programBeneficiaryId: pb.id, designatedNumber: pb.designatedNumber, fullName: pb.beneficiary.fullName, status: reason ? "SKIPPED" : complete ? "COMPLETE" : "PENDING", reason, attendanceTime: null as string | null, attendanceTimes: {} as Partial<Record<AttendanceSlot, string>> };
      });
      const byId = new Map(results.map((row) => [row.programBeneficiaryId, row]));
      const eligible = people.filter((pb) => byId.get(pb.id)!.status === "PENDING").map((pb) => {
        const brgy = (pb.beneficiary.barangay || "").toUpperCase(), sitio = (pb.beneficiary.sitio || "").toUpperCase();
        const wp = program.tupadWorkPrograms.find((wp) => wp.barangay.toUpperCase() === brgy || wp.projectLocation?.toUpperCase() === brgy);
        const items = wp?.items.filter((item) => item.dayNumber === day.dayNumber) || [];
        const item = (sitio ? items.find((item) => item.area.toUpperCase().includes(sitio)) : undefined) || items[0];
        const times = automatic ? planMissingTimes(day.workDate, pb.attendanceRecords[0], enforceDuration) : null;
        if (automatic && !times) byId.get(pb.id)!.reason = "Existing punches conflict with the shift schedule. Review this day.";
        return { pb, times, assignment: { programBeneficiaryId: pb.id, workProgramItemId: item?.id, workArea: item?.area, activityName: item?.specificActivities } };
      });
      for (const slot of slots) {
        const field = ATTENDANCE_FIELDS[slot];
        const timeRange = getMasterlistAttendanceRange(day.workDate, slot, wholeDay);
        const rows = eligible.flatMap(({ pb, times, assignment }) => {
          if (automatic) return times?.[slot] ? [{ ...assignment, slotTime: times[slot] }] : [];
          const slotTime = new Date(randomInt(timeRange.start.getTime() / 1000, timeRange.end.getTime() / 1000 + 1) * 1000);
          const existing = pb.attendanceRecords[0];
          const timeIn = slot === "MORNING_OUT" ? existing?.morningTimeIn : slot === "AFTERNOON_OUT" ? existing?.afternoonTimeIn : null;
          if (enforceDuration && timeIn && slotTime.getTime() - timeIn.getTime() < 3 * 60 * 60 * 1000) {
            byId.get(pb.id)!.reason = "Time-out requires at least 3 hours after time-in.";
            return [];
          }
          return [{ ...assignment, slotTime }];
        });
        const records = await writeAttendanceSlot(tx, {
          programId: program.id, workDayId: day.id, attendanceDate: day.workDate, slot, now,
          userId: user.id, source: "MASTERLIST_BULK", deviceId: "ADMIN_WEB_ROSTER", rows,
        });
        if (wholeDay && records.length !== rows.length) throw new BulkAttendanceError("Attendance changed while saving. Refresh and retry.", 409);
        for (const record of records) {
          const row = byId.get(record.programBeneficiaryId)!;
          const time = record[field]!.toISOString();
          row.status = "RECORDED";
          row.attendanceTimes[slot] = time;
          if (!wholeDay) row.attendanceTime = time;
        }
        if (records.length) await tx.auditLog.createMany({ data: records.map((record) => ({
          userId: user.id, action: "ATTENDANCE_RECORDED_FROM_MASTERLIST", entityType: "ATTENDANCE_RECORD", entityId: record.id,
          metadata: JSON.stringify({ programId: program.id, programBeneficiaryId: record.programBeneficiaryId, workDayId: day.id,
            dayNumber: day.dayNumber, attendanceDate: day.workDate, slot, attendanceTime: record[field]!.toISOString(), recordedAt: now.toISOString(),
            timePolicy: "RANDOM_WITHIN_PHILIPPINE_TIME_RANGE", timeRange: { start: timeRange.start.toISOString(), end: timeRange.end.toISOString() },
            shiftMode: body.shiftMode, source: "MASTERLIST_BULK", remarks: body.remarks || null }),
        })) });
      }
      for (const row of results) if (row.status === "PENDING") {
        row.status = "SKIPPED";
        row.reason ||= "Already recorded by another request or the schedule changed; original data was kept.";
      }
      const updatedCount = results.filter((row) => row.status === "RECORDED").length;
      return { success: true, updatedCount, skippedCount: results.filter((row) => row.status === "SKIPPED").length,
        workDay: { id: day.id, dayNumber: day.dayNumber, workDate: day.workDate }, slot: body.shiftMode,
        slotLabel: wholeDay ? "Whole Day" : ATTENDANCE_SLOT_LABELS[slots[0]], timeRangeLabel: wholeDay ? WHOLE_DAY_RANGE_LABEL : MASTERLIST_ATTENDANCE_RANGES[slots[0]].label, results };
    }, { timeout: 30000, maxWait: 5000, isolationLevel: wholeDay ? "Serializable" : undefined });
    return NextResponse.json(result);
  } catch (error: any) {
    if (error instanceof BulkAttendanceError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Invalid attendance request." }, { status: 400 });
    if (["P2034", "P2028"].includes(error?.code) || (error?.code === "P2010" && ["40001", "40P01"].includes(error.meta?.code))) return NextResponse.json({ error: "Attendance changed while saving. Refresh and retry; existing records were kept." }, { status: 409 });
    console.error("Bulk attendance failed", { code: error?.code || error?.name });
    return NextResponse.json({ error: "Attendance could not be saved. Refresh the masterlist before retrying." }, { status: 500 });
  }
}
