import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { canMoveAccomplishmentPhotos, isAdminUser, isFieldCoordinator } from "@/lib/permissions";
import { detectPhotoStage } from "@/lib/photo-stage";
import prisma from "@/lib/prisma";
import { normalizeBarangayName } from "@/lib/utils";

const moveRequest = z.object({
  ids: z.array(z.string().trim().min(1)).nonempty(),
  programId: z.string().trim().min(1),
  workProgramItemId: z.string().trim().min(1).optional(),
});

class MoveError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser(request);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!canMoveAccomplishmentPhotos(user)) {
      return NextResponse.json({ error: "Your role cannot move these photos." }, { status: 403 });
    }
    const parsed = moveRequest.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Select photos and a destination program." }, { status: 400 });
    const { programId, workProgramItemId } = parsed.data;
    const ids = [...new Set(parsed.data.ids)];
    const count = await prisma.$transaction(async (tx) => {
      const destination = await tx.program.findUnique({
        where: { id: programId },
        select: { status: true, workDays: { select: { id: true, dayNumber: true } } },
      });
      if (!destination || (isFieldCoordinator(user) && destination.status === "CLOSED")) {
        throw new MoveError("The destination program is unavailable.", 404);
      }
      const photos = await tx.accomplishmentPhoto.findMany({
        where: { id: { in: ids }, isPurged: false, program: isFieldCoordinator(user) ? { status: { not: "CLOSED" } } : undefined },
        select: {
          id: true, programId: true, barangay: true, specificActivity: true, workArea: true, workProgramItemId: true,
          workDay: { select: { dayNumber: true } },
          workProgramItem: { select: { dayNumber: true, specificActivities: true, area: true } },
        },
      });
      if (photos.length !== ids.length) throw new MoveError("Some selected photos are unavailable. Refresh the gallery and select them again.", 409);
      const assigned = !isAdminUser(user) && user.role !== "DOLE_COORDINATOR" && user.assignedBarangay;
      if (assigned && photos.some(p => !p.barangay || normalizeBarangayName(p.barangay) !== normalizeBarangayName(assigned))) {
        throw new MoveError("You can only move photos in your assigned barangay.", 403);
      }
      const item = workProgramItemId ? await tx.tupadWorkProgramItem.findFirst({
        where: { id: workProgramItemId, workProgram: { programId } },
        select: { id: true, dayNumber: true, specificActivities: true, area: true, workProgram: { select: { barangay: true } } },
      }) : null;
      if (workProgramItemId && !item) throw new MoveError("Choose an activity from the destination program.", 400);
      if (item && photos.some(p => !p.barangay || normalizeBarangayName(p.barangay) !== normalizeBarangayName(item.workProgram.barangay))) {
        throw new MoveError("The selected activity must belong to the photos’ barangay.", 400);
      }

      const days = new Map(destination.workDays.map(d => [d.dayNumber, d.id]));
      const groups = new Map<string, { ids: string[]; workDayId: string | null; specificActivity?: string; workArea?: string }>();
      for (const photo of photos) {
        if (photo.programId === programId && (!item || item.id === photo.workProgramItemId)) continue;
        const day = item?.dayNumber ?? photo.workDay?.dayNumber ?? photo.workProgramItem?.dayNumber;
        if (day != null && !days.has(day)) throw new MoveError(`The destination has no Work Day ${day}. Choose a scheduled activity with an available day.`, 409);
        const workDayId = day != null ? days.get(day)! : null;
        const specificActivity = item
          ? `[${detectPhotoStage(photo.specificActivity)}] ${item.specificActivities}`
          : photo.specificActivity ? undefined : photo.workProgramItem?.specificActivities;
        const workArea = item?.area ?? (photo.workArea ? undefined : photo.workProgramItem?.area);
        const key = JSON.stringify([workDayId, specificActivity, workArea]);
        const group = groups.get(key) ?? { ids: [], workDayId, specificActivity, workArea };
        group.ids.push(photo.id);
        groups.set(key, group);
      }
      let moved = 0;
      for (const group of groups.values()) {
        const result = await tx.accomplishmentPhoto.updateMany({
          where: { id: { in: group.ids } },
          data: { programId, workDayId: group.workDayId, workProgramItemId: item?.id ?? null, specificActivity: group.specificActivity, workArea: group.workArea },
        });
        moved += result.count;
      }
      if (moved) await tx.auditLog.create({
        data: { userId: user.id, action: "PHOTO_BATCH_MOVED", entityType: "ACCOMPLISHMENT_PHOTO",
          metadata: JSON.stringify({ programId, workProgramItemId, moved, ids: [...groups.values()].flatMap(group => group.ids) }) },
      });
      return moved;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ count });
  } catch (error) {
    if (error instanceof MoveError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && error.code === "P2034") {
      return NextResponse.json({ error: "The selection changed during the move. Refresh and try again." }, { status: 409 });
    }
    console.error("Batch photo move failed", error);
    return NextResponse.json({ error: "Could not move the selected photos. Try again." }, { status: 500 });
  }
}
