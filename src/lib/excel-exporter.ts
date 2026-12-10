import ExcelJS from "exceljs";
import prisma from "./prisma";
import { format } from "date-fns";
import {
  populateCompletionReport,
  type BarangayReportEdit,
  type ReportLayoutSettings,
} from "./completion-report-template";
import { completionBarangay } from "./accomplishment-work-schedule";
import type { DocumentationPhoto, ReportPhoto, SelectedReportPhotoInput } from "./completion-report-photos";

export async function generateAttendanceExcel(programId: string): Promise<Buffer> {
  const program = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      workDays: { orderBy: { dayNumber: "asc" } },
      programBeneficiaries: {
        include: {
          beneficiary: true,
          attendanceRecords: true,
        },
        orderBy: { designatedNumber: "asc" },
      },
    },
  });

  if (!program) throw new Error("Program not found");

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "LGU Dingalan - PESO TUPAD System";
  workbook.created = new Date();

  // Group by barangay or create consolidated sheet
  const worksheet = workbook.addWorksheet("CONSOLIDATED ATTENDANCE", {
    views: [{ state: "frozen", xSplit: 2, ySplit: 7 }],
  });

  // Headers matching Reference 2: ATTENDANCE TEMPLATE FOR TUPAD.xlsx
  worksheet.mergeCells("A1:N1");
  worksheet.getCell("A1").value = "LOCAL GOVERNMENT UNIT OF DINGALAN, AURORA";
  worksheet.getCell("A1").font = { name: "Arial", size: 12, bold: true };
  worksheet.getCell("A1").alignment = { horizontal: "center" };

  worksheet.mergeCells("A2:N2");
  worksheet.getCell("A2").value = "PUBLIC EMPLOYMENT SERVICE OFFICE (PESO) - DOLE TUPAD PROGRAM";
  worksheet.getCell("A2").font = { name: "Arial", size: 11, bold: true };
  worksheet.getCell("A2").alignment = { horizontal: "center" };

  worksheet.mergeCells("A3:N3");
  worksheet.getCell("A3").value = `PROGRAM: ${program.programName.toUpperCase()} (${program.programCode})`;
  worksheet.getCell("A3").font = { name: "Arial", size: 10, bold: true };
  worksheet.getCell("A3").alignment = { horizontal: "center" };

  worksheet.mergeCells("A4:N4");
  worksheet.getCell("A4").value = `MUNICIPALITY: DINGALAN | PROVINCE: AURORA | REQUIRED WORK DAYS: ${program.requiredWorkDays} DAYS`;
  worksheet.getCell("A4").font = { name: "Arial", size: 10, italic: true };
  worksheet.getCell("A4").alignment = { horizontal: "center" };

  // Table Columns
  // Row 6: Day headers
  // Row 7: Morning/Afternoon Time In/Out headers
  worksheet.getCell("A6").value = "DESIGNATED";
  worksheet.getCell("A7").value = "NUMBER";
  worksheet.mergeCells("A6:A7");

  worksheet.getCell("B6").value = "NAME OF BENEFICIARY";
  worksheet.getCell("B7").value = "(Last Name, First Name, Middle Name)";
  worksheet.mergeCells("B6:B7");

  worksheet.getCell("C6").value = "BARANGAY";
  worksheet.getCell("C7").value = "SITIO";
  worksheet.mergeCells("C6:C7");

  worksheet.getCell("D6").value = "TABLE";
  worksheet.getCell("D7").value = "SLOT";
  worksheet.mergeCells("D6:D7");

  let colIdx = 5;
  const numDays = program.workDays.length > 0 ? program.workDays.length : program.requiredWorkDays;

  for (let d = 1; d <= numDays; d++) {
    const startColLetter = getColLetter(colIdx);
    const endColLetter = getColLetter(colIdx + 3);
    const dayObj = program.workDays.find((wd) => wd.dayNumber === d);
    const dayLabel = dayObj ? `DAY ${d} (${dayObj.workDate})` : `DAY ${d}`;

    worksheet.mergeCells(`${startColLetter}6:${endColLetter}6`);
    worksheet.getCell(`${startColLetter}6`).value = dayLabel;
    worksheet.getCell(`${startColLetter}6`).alignment = { horizontal: "center" };
    worksheet.getCell(`${startColLetter}6`).font = { bold: true };
    worksheet.getCell(`${startColLetter}6`).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFDCE6F1" },
    };

    worksheet.getCell(`${getColLetter(colIdx)}7`).value = "AM IN";
    worksheet.getCell(`${getColLetter(colIdx + 1)}7`).value = "AM OUT";
    worksheet.getCell(`${getColLetter(colIdx + 2)}7`).value = "PM IN";
    worksheet.getCell(`${getColLetter(colIdx + 3)}7`).value = "PM OUT";

    colIdx += 4;
  }

  // Style Header Rows
  worksheet.getRow(6).font = { bold: true, size: 9 };
  worksheet.getRow(7).font = { bold: true, size: 9 };
  worksheet.getRow(6).alignment = { horizontal: "center", vertical: "middle" };
  worksheet.getRow(7).alignment = { horizontal: "center", vertical: "middle" };

  // Data rows
  let rowIdx = 8;
  for (const pb of program.programBeneficiaries) {
    const row = worksheet.getRow(rowIdx);
    row.alignment = { vertical: "middle" };
    row.font = { name: "Arial", size: 9 };

    row.getCell(1).value = pb.designatedNumber;
    row.getCell(2).value = pb.beneficiary.fullName;
    row.getCell(3).value = pb.beneficiary.barangay || "";
    row.getCell(4).value = pb.tableNumber || "";

    let dayCol = 5;
    for (let d = 1; d <= numDays; d++) {
      const dayObj = program.workDays.find((wd) => wd.dayNumber === d);
      const rec = dayObj
        ? pb.attendanceRecords.find((a) => a.workDayId === dayObj.id || a.attendanceDate === dayObj.workDate)
        : null;

      const slotValues = [
        rec?.morningTimeIn,
        rec?.morningTimeOut,
        rec?.afternoonTimeIn,
        rec?.afternoonTimeOut,
      ];

      slotValues.forEach((stamp, offset) => {
        const cell = row.getCell(dayCol + offset);
        const isPresent = Boolean(stamp);
        cell.value = isPresent ? "✓" : "-";
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.font = isPresent
          ? { name: "Arial", size: 11, bold: true, color: { argb: "FF047857" } }
          : { name: "Arial", size: 9, color: { argb: "FF94A3B8" } };
      });

      dayCol += 4;
    }

    rowIdx++;
  }

  // Set widths
  worksheet.getColumn(1).width = 12;
  worksheet.getColumn(2).width = 30;
  worksheet.getColumn(3).width = 16;
  worksheet.getColumn(4).width = 12;
  for (let c = 5; c < colIdx; c++) {
    worksheet.getColumn(c).width = 9;
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function generateWorkProgramExcel(programId: string): Promise<Buffer> {
  const program = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      tupadWorkPrograms: {
        include: {
          items: { orderBy: [{ dayNumber: "asc" }, { orderIndex: "asc" }] },
        },
      },
    },
  });

  if (!program) throw new Error("Program not found");

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "LGU Dingalan - PESO TUPAD System";
  workbook.created = new Date();

  const workPrograms = program.tupadWorkPrograms;

  // Create Consolidated Sheet
  const ws = workbook.addWorksheet("10-DAY TUPAD WORK PROGRAM", {
    views: [{ state: "frozen", ySplit: 8 }],
  });

  let rowIdx = 1;

  for (const wp of workPrograms) {
    ws.mergeCells(`A${rowIdx}:H${rowIdx}`);
    ws.getCell(`A${rowIdx}`).value = "TUPAD Work Program (10 Days)";
    ws.getCell(`A${rowIdx}`).font = { name: "Arial", size: 12, bold: true };

    rowIdx++;
    ws.mergeCells(`A${rowIdx}:H${rowIdx}`);
    ws.getCell(`A${rowIdx}`).value = "Municipality of Dingalan";
    ws.getCell(`A${rowIdx}`).font = { name: "Arial", size: 10, italic: true };

    rowIdx++;
    ws.getCell(`A${rowIdx}`).value = "Project Location:";
    ws.getCell(`B${rowIdx}`).value = wp.projectLocation || wp.barangay;
    ws.getCell(`A${rowIdx}`).font = { bold: true };
    ws.getCell(`B${rowIdx}`).font = { bold: true };

    rowIdx++;
    ws.getCell(`A${rowIdx}`).value = "No. of Beneficiaries:";
    ws.getCell(`B${rowIdx}`).value = wp.beneficiaryCount;
    ws.getCell(`A${rowIdx}`).font = { bold: true };
    ws.getCell(`B${rowIdx}`).font = { bold: true };

    rowIdx++;
    ws.getCell(`A${rowIdx}`).value = "Nature of Work:";
    ws.mergeCells(`B${rowIdx}:H${rowIdx}`);
    ws.getCell(`B${rowIdx}`).value = wp.natureOfWork || program.natureOfWork || "Environmental Cleaning & Maintenance";
    ws.getCell(`A${rowIdx}`).font = { bold: true };

    rowIdx++;
    ws.getCell(`A${rowIdx}`).value = "Working Hours:";
    ws.mergeCells(`B${rowIdx}:H${rowIdx}`);
    ws.getCell(`B${rowIdx}`).value = wp.workingHours || "Not Exceed Eight (8) Hours a day (8:00 AM–12:00 NN; 1:00 PM–5:00 PM)";
    ws.getCell(`A${rowIdx}`).font = { bold: true };

    rowIdx++;
    // Table Header
    const tableHeaderRow = rowIdx;
    ws.getCell(`A${tableHeaderRow}`).value = "DAY";
    ws.getCell(`B${tableHeaderRow}`).value = "Specific Activities";
    ws.getCell(`C${tableHeaderRow}`).value = "AREA";
    ws.getCell(`D${tableHeaderRow}`).value = "MALE";
    ws.getCell(`E${tableHeaderRow}`).value = "FEMALE";
    ws.getCell(`F${tableHeaderRow}`).value = "SC/PWD MALE";
    ws.getCell(`G${tableHeaderRow}`).value = "SC/PWD FEMALE";
    ws.getCell(`H${tableHeaderRow}`).value = "TOTAL";

    const header = ws.getRow(tableHeaderRow);
    header.font = { bold: true, size: 9, color: { argb: "FFFFFFFF" } };
    header.alignment = { horizontal: "center", vertical: "middle" };
    header.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0C3B6D" },
    };

    rowIdx++;

    // Group items by day
    for (const item of wp.items) {
      const row = ws.getRow(rowIdx);
      row.getCell(1).value = item.dayNumber;
      row.getCell(2).value = item.specificActivities;
      row.getCell(3).value = item.area;
      row.getCell(4).value = item.maleCount || "";
      row.getCell(5).value = item.femaleCount || "";
      row.getCell(6).value = item.scPwdMaleCount || "";
      row.getCell(7).value = item.scPwdFemaleCount || "";
      row.getCell(8).value = item.totalCount || item.maleCount + item.femaleCount || "";

      row.alignment = { vertical: "middle" };
      row.font = { size: 9 };
      rowIdx++;
    }

    rowIdx += 2; // Spacing between barangays
  }

  // Set widths
  ws.getColumn(1).width = 8;
  ws.getColumn(2).width = 46;
  ws.getColumn(3).width = 36;
  ws.getColumn(4).width = 10;
  ws.getColumn(5).width = 10;
  ws.getColumn(6).width = 14;
  ws.getColumn(7).width = 16;
  ws.getColumn(8).width = 10;

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export interface AccomplishmentExportOptions {
  approvedPhotosOnly?: boolean;
  selectedBarangays?: string[];
  selectedPhotos?: SelectedReportPhotoInput[];
  barangayEdits?: Record<string, BarangayReportEdit>;
  layout?: ReportLayoutSettings;
  clientEmbedPhotos?: boolean;
}

export async function generateAccomplishmentExcel(
  programId: string,
  options: AccomplishmentExportOptions = {}
): Promise<Buffer> {
  const hasCustomSelection = Array.isArray(options.selectedPhotos);

  const program = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      programBeneficiaries: {
        where: { participationStatus: { not: "REPLACED" } },
        select: { id: true, beneficiary: { select: { barangay: true } } },
      },
      workDays: { orderBy: { dayNumber: "asc" } },
      ...(!hasCustomSelection
        ? {
            accomplishmentPhotos: {
              where: { status: options.approvedPhotosOnly ? "APPROVED" : { not: "REJECTED" } },
              select: {
                id: true,
                workDayId: true,
                workProgramItemId: true,
                barangay: true,
                specificActivity: true,
                workArea: true,
                status: true,
                fileName: true,
                capturedAt: true,
                isPurged: true,
                latitude: true,
                longitude: true,
              },
              orderBy: [{ capturedAt: "asc" }, { id: "asc" }],
            },
          }
        : {}),
      tupadWorkPrograms: {
        include: { items: { orderBy: [{ dayNumber: "asc" }, { orderIndex: "asc" }] } },
      },
    },
  });
  if (!program) throw new Error("Program not found");

  const normalizedProgram = {
    ...program,
    accomplishmentPhotos: (program as any).accomplishmentPhotos || [],
    attendanceRecords: [],
  };

  let customPhotosByBarangay: Map<string, DocumentationPhoto[]> | undefined;

  if (hasCustomSelection) {
    const requestedEntries = options.selectedPhotos || [];
    const uniquePhotoIds = [...new Set(requestedEntries.map((e) => e.photoId).filter(Boolean))];

    const crossProgramPhotos = uniquePhotoIds.length
      ? await prisma.accomplishmentPhoto.findMany({
          where: {
            id: { in: uniquePhotoIds },
            isPurged: false,
            ...(options.approvedPhotosOnly ? { status: "APPROVED" } : {}),
          },
          select: {
            id: true,
            workDayId: true,
            workProgramItemId: true,
            barangay: true,
            specificActivity: true,
            workArea: true,
            status: true,
            fileName: true,
            capturedAt: true,
            isPurged: true,
            latitude: true,
            longitude: true,
            workDay: { select: { dayNumber: true, workDate: true } },
            workProgramItem: { select: { dayNumber: true, area: true, specificActivities: true } },
          },
        })
      : [];

    const dbPhotoMap = new Map(crossProgramPhotos.map((p) => [p.id, p]));
    const targetDayDateMap = new Map(program.workDays.map((d) => [d.dayNumber, d.workDate]));
    customPhotosByBarangay = new Map<string, DocumentationPhoto[]>();

    for (const entry of requestedEntries) {
      const dbPhoto = dbPhotoMap.get(entry.photoId);
      if (!dbPhoto) continue;

      const targetBrgyKey = completionBarangay(entry.targetBarangay || dbPhoto.barangay);
      if (!targetBrgyKey) continue;

      const dayNumber =
        entry.targetDayNumber != null && Number.isFinite(Number(entry.targetDayNumber))
          ? Number(entry.targetDayNumber)
          : dbPhoto.workDay?.dayNumber ?? dbPhoto.workProgramItem?.dayNumber ?? undefined;

      const workDate =
        (dayNumber ? targetDayDateMap.get(dayNumber) : undefined) || dbPhoto.workDay?.workDate || "";

      const rawActivity = entry.specificActivity ?? dbPhoto.specificActivity ?? "";
      const stageMatch = rawActivity.match(/^\s*(?:\[(BEFORE|DURING|AFTER)\]|(BEFORE|DURING|AFTER)\s*[:\-–])/i);
      const stage = (entry.stage || stageMatch?.[1] || stageMatch?.[2] || "UNLABELLED").toUpperCase();

      const parsedCapturedAt =
        entry.capturedAt != null
          ? new Date(entry.capturedAt)
          : dbPhoto.capturedAt;

      const reportPhoto: ReportPhoto = {
        id: dbPhoto.id,
        workDayId: dbPhoto.workDayId,
        workProgramItemId: dbPhoto.workProgramItemId,
        barangay: entry.targetBarangay || dbPhoto.barangay,
        specificActivity: rawActivity || null,
        workArea: entry.workArea ?? dbPhoto.workArea ?? dbPhoto.workProgramItem?.area ?? null,
        status: dbPhoto.status,
        fileName: dbPhoto.fileName,
        capturedAt: parsedCapturedAt && !Number.isNaN(parsedCapturedAt.getTime()) ? parsedCapturedAt : null,
        isPurged: dbPhoto.isPurged,
        latitude: entry.latitude ?? dbPhoto.latitude,
        longitude: entry.longitude ?? dbPhoto.longitude,
      };

      const list = customPhotosByBarangay.get(targetBrgyKey) || [];
      list.push({
        photo: reportPhoto,
        dayNumber,
        workDate,
        stage,
        includeGeotagInCaption: entry.includeGeotagInCaption ?? true,
        customCaption: entry.customCaption ?? null,
      });
      customPhotosByBarangay.set(targetBrgyKey, list);
    }
  }

  const loadSinglePhoto = async (photo: ReportPhoto): Promise<string | null> => {
    if (photo.isPurged) return null;
    const record = await prisma.accomplishmentPhoto.findFirst({
      where: hasCustomSelection
        ? {
            id: photo.id,
            isPurged: false,
            ...(options.approvedPhotosOnly ? { status: "APPROVED" } : {}),
          }
        : {
            id: photo.id,
            programId,
            isPurged: false,
            status: options.approvedPhotosOnly ? "APPROVED" : { not: "REJECTED" },
          },
      select: { fileKey: true },
    });
    return record?.fileKey || null;
  };

  const batchLoadPhotos = async (photos: ReportPhoto[]): Promise<Map<string, string | null>> => {
    const map = new Map<string, string | null>();
    const ids = [...new Set(photos.filter((p) => !p.isPurged).map((p) => p.id))];
    if (ids.length === 0) return map;

    if (typeof (prisma.accomplishmentPhoto as any).findMany === "function") {
      const rows = await prisma.accomplishmentPhoto.findMany({
        where: hasCustomSelection
          ? {
              id: { in: ids },
              isPurged: false,
              ...(options.approvedPhotosOnly ? { status: "APPROVED" } : {}),
            }
          : {
              id: { in: ids },
              programId,
              isPurged: false,
              status: options.approvedPhotosOnly ? "APPROVED" : { not: "REJECTED" },
            },
        select: { id: true, fileKey: true },
      });

      let needsSingleFallback = false;
      for (const row of rows) {
        if (row.fileKey === undefined) {
          needsSingleFallback = true;
        } else {
          map.set(row.id, row.fileKey || null);
        }
      }
      if (!needsSingleFallback) return map;
    }

    for (const photo of photos) {
      if (photo.isPurged || map.has(photo.id)) continue;
      map.set(photo.id, await loadSinglePhoto(photo));
    }
    return map;
  };

  return populateCompletionReport(
    normalizedProgram,
    loadSinglePhoto,
    {
      selectedBarangays: options.selectedBarangays,
      customPhotosByBarangay,
      barangayEdits: options.barangayEdits,
      layout: options.layout,
      batchLoadPhotos,
      clientEmbedPhotos: options.clientEmbedPhotos,
    }
  );
}

/**
 * Generates an official Orientation & Stub Distribution Excel Report
 */
export async function generateOrientationExcel(programId: string): Promise<Buffer> {
  const program = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      programBeneficiaries: {
        where: { participationStatus: { not: "REPLACED" } },
        include: {
          beneficiary: true,
          orientationAttendance: true,
          stubDistributions: true,
        },
        orderBy: { designatedNumber: "asc" },
      },
    },
  });

  if (!program) throw new Error("Program not found");

  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet("Orientation & Stubs");

  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = `${program.programName} - ORIENTATION & STUB DISTRIBUTION REPORT`;
  ws.getCell("A1").font = { bold: true, size: 12 };

  const headers = ["#", "DESIGNATED NO.", "FULL NAME", "BARANGAY", "TABLE NO.", "STUB STATUS", "ORIENTATION STATUS", "SCANNED AT"];
  const headerRow = ws.getRow(3);
  headers.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h;
  });
  headerRow.font = { bold: true };

  program.programBeneficiaries.forEach((pb, idx) => {
    const r = ws.getRow(idx + 4);
    const stub = pb.stubDistributions?.[0];
    const orient = pb.orientationAttendance?.[0];
    r.getCell(1).value = idx + 1;
    r.getCell(2).value = pb.designatedNumber;
    r.getCell(3).value = pb.beneficiary.fullName;
    r.getCell(4).value = pb.beneficiary.barangay || "Dingalan";
    r.getCell(5).value = pb.tableNumber || "-";
    r.getCell(6).value = stub?.status || "PENDING";
    r.getCell(7).value = orient?.status || "ABSENT";
    r.getCell(8).value = orient?.scannedAt ? format(new Date(orient.scannedAt), "yyyy-MM-dd hh:mm a") : "-";
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * Generates an official Payout Verification Excel Report
 */
export async function generatePayoutExcel(programId: string): Promise<Buffer> {
  const program = await prisma.program.findUnique({
    where: { id: programId },
    include: {
      programBeneficiaries: {
        where: { participationStatus: { not: "REPLACED" } },
        include: {
          beneficiary: true,
          payouts: { include: { verifiedBy: { select: { fullName: true } } } },
        },
        orderBy: { designatedNumber: "asc" },
      },
    },
  });

  if (!program) throw new Error("Program not found");

  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet("Payout Verification");

  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = `${program.programName} - PAYOUT VERIFICATION REPORT`;
  ws.getCell("A1").font = { bold: true, size: 12 };

  const headers = ["#", "DESIGNATED NO.", "FULL NAME", "BARANGAY", "PAYOUT STATUS", "PAYOUT DATE", "VERIFIED BY", "REMARKS"];
  const headerRow = ws.getRow(3);
  headers.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h;
  });
  headerRow.font = { bold: true };

  program.programBeneficiaries.forEach((pb, idx) => {
    const r = ws.getRow(idx + 4);
    const payout = pb.payouts?.[0];
    r.getCell(1).value = idx + 1;
    r.getCell(2).value = pb.designatedNumber;
    r.getCell(3).value = pb.beneficiary.fullName;
    r.getCell(4).value = pb.beneficiary.barangay || "Dingalan";
    r.getCell(5).value = payout?.status || "PENDING";
    r.getCell(6).value = payout?.payoutDate || "-";
    r.getCell(7).value = payout?.verifiedBy?.fullName || "-";
    r.getCell(8).value = payout?.remarks || "";
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * Generates an official Excel Masterlist of Beneficiaries Flagged for Replacement
 * Includes original beneficiary, replacement applicant, declared dependent, reason,
 * remarks (Replaced - [Original Beneficiary Name] or pending remarks), and approval status (Approved vs Pending).
 */
export async function generateFlaggedReplacementsExcel(programId: string): Promise<Buffer> {
  const program = await prisma.program.findUnique({
    where: { id: programId },
  });

  if (!program) throw new Error("Program not found");

  const replacements = await prisma.beneficiaryReplacement.findMany({
    where: { programId },
    include: {
      originalProgramBeneficiary: {
        include: {
          beneficiary: {
            include: { dependents: true },
          },
        },
      },
      replacementProgramBeneficiary: {
        include: {
          beneficiary: {
            include: {
              dependents: true,
              documents: true,
            },
          },
        },
      },
      initiatedBy: { select: { fullName: true, role: true } },
      approvedBy: { select: { fullName: true, role: true } },
    },
    orderBy: [
      { originalProgramBeneficiary: { designatedNumber: "asc" } },
      { initiatedAt: "desc" },
    ],
  });

  // Also query any program beneficiaries with participationStatus = FLAGGED_FOR_REPLACEMENT
  // who do not yet have a replacement record
  const existingOrigPbIds = new Set(replacements.map((r) => r.originalProgramBeneficiaryId));
  const unlinkedFlaggedPb = await prisma.programBeneficiary.findMany({
    where: {
      programId,
      participationStatus: "FLAGGED_FOR_REPLACEMENT",
      id: { notIn: Array.from(existingOrigPbIds) },
    },
    include: {
      beneficiary: { include: { dependents: true } },
      stubDistributions: {
        where: { status: "FLAGGED_REPLACEMENT" },
        include: { distributedBy: { select: { fullName: true } } },
        orderBy: { distributedAt: "desc" },
      },
    },
    orderBy: { designatedNumber: "asc" },
  });

  interface UnifiedRow {
    designatedNumber: string | number;
    originalName: string;
    barangaySitio: string;
    replacementName: string;
    dependentInfo: string;
    reason: string;
    remarks: string;
    status: string;
    initiatorText: string;
    approverText: string;
    uploadedIdsText: string;
  }

  const rows: UnifiedRow[] = [];

  for (const rep of replacements) {
    const origPb = rep.originalProgramBeneficiary;
    const candPb = rep.replacementProgramBeneficiary;
    const origBene = origPb?.beneficiary;
    const candBene = candPb?.beneficiary;
    const dep = candBene?.dependents?.[0];

    const isOrigAsDep =
      Boolean(origBene?.fullName) &&
      Boolean(dep?.fullName) &&
      dep!.fullName.trim().toUpperCase() === origBene!.fullName.trim().toUpperCase();

    const dependentText = dep
      ? `${dep.fullName} (${dep.relationship || "DEPENDENT"}${dep.age ? `, ${dep.age} y/o` : ""})${
          isOrigAsDep ? " [ORIGINAL BENEFICIARY AS DEPENDENT]" : ""
        }`
      : "—";

    const docs = candBene?.documents || [];
    const docTypes = docs.map((d) => d.documentType);
    const uploadedIdsText =
      docs.length > 0
        ? `${docs.length} IDs (${docTypes.join(", ")})`
        : "None Uploaded";

    const isApproved = rep.status === "APPROVED";
    const isPending = rep.status === "PENDING";

    let remarks = "";
    if (isApproved) {
      remarks = `Replaced - ${origBene?.fullName || "Original Beneficiary"}`;
    } else if (isPending) {
      remarks = `Pending Admin/PESO Approval — ${rep.reason}`;
    } else {
      remarks = `Replacement Rejected — ${rep.reason}`;
    }

    const initiatorText = rep.initiatedBy?.fullName
      ? `${rep.initiatedBy.fullName} (${format(new Date(rep.initiatedAt), "MM/dd/yyyy HH:mm")})`
      : format(new Date(rep.initiatedAt), "MM/dd/yyyy HH:mm");

    const approverText = isApproved
      ? rep.approvedBy?.fullName
        ? `${rep.approvedBy.fullName} (${rep.approvedAt ? format(new Date(rep.approvedAt), "MM/dd/yyyy HH:mm") : ""})`
        : `Admin/PESO (${rep.approvedAt ? format(new Date(rep.approvedAt), "MM/dd/yyyy HH:mm") : ""})`
      : isPending
      ? "Pending Assessment"
      : `Rejected by ${rep.approvedBy?.fullName || "Admin"}`;

    rows.push({
      designatedNumber: origPb?.designatedNumber || 0,
      originalName: origBene?.fullName || "N/A",
      barangaySitio: `${origBene?.barangay || "Dingalan"}${origBene?.sitio ? `, ${origBene.sitio}` : ""}`,
      replacementName: candBene?.fullName || "Pending Candidate Entry",
      dependentInfo: dependentText,
      reason: rep.reason || "Flagged in field distribution",
      remarks,
      status: rep.status,
      initiatorText,
      approverText,
      uploadedIdsText,
    });
  }

  for (const pb of unlinkedFlaggedPb) {
    const dist = pb.stubDistributions?.[0];
    const initiatorText = dist?.distributedBy?.fullName
      ? `${dist.distributedBy.fullName} (${format(new Date(dist.distributedAt), "MM/dd/yyyy HH:mm")})`
      : dist?.distributedAt
      ? format(new Date(dist.distributedAt), "MM/dd/yyyy HH:mm")
      : "Field Coordinator";

    rows.push({
      designatedNumber: pb.designatedNumber,
      originalName: pb.beneficiary?.fullName || "N/A",
      barangaySitio: `${pb.beneficiary?.barangay || "Dingalan"}${pb.beneficiary?.sitio ? `, ${pb.beneficiary.sitio}` : ""}`,
      replacementName: "Awaiting Candidate Entry",
      dependentInfo: "—",
      reason: dist?.remarks || "Flagged during stub distribution",
      remarks: "Flagged for Onsite Replacement (Awaiting Candidate Entry)",
      status: "PENDING",
      initiatorText,
      approverText: "Pending Assessment",
      uploadedIdsText: "None Uploaded",
    });
  }

  rows.sort((a, b) => Number(a.designatedNumber) - Number(b.designatedNumber));

  const totalFlagged = rows.length;
  const totalApproved = rows.filter((r) => r.status === "APPROVED").length;
  const totalPending = rows.filter((r) => r.status === "PENDING").length;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "LGU Dingalan - PESO TUPAD System";
  workbook.created = new Date();

  const ws = workbook.addWorksheet("FLAGGED REPLACEMENTS", {
    views: [{ state: "frozen", xSplit: 2, ySplit: 7 }],
  });

  // Header Titles
  ws.mergeCells("A1:L1");
  ws.getCell("A1").value = "LOCAL GOVERNMENT UNIT OF DINGALAN, AURORA";
  ws.getCell("A1").font = { name: "Arial", size: 12, bold: true, color: { argb: "FF0C3B6D" } };
  ws.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };

  ws.mergeCells("A2:L2");
  ws.getCell("A2").value = "PUBLIC EMPLOYMENT SERVICE OFFICE (PESO) - DOLE TUPAD PROGRAM";
  ws.getCell("A2").font = { name: "Arial", size: 11, bold: true };
  ws.getCell("A2").alignment = { horizontal: "center", vertical: "middle" };

  ws.mergeCells("A3:L3");
  ws.getCell("A3").value = "OFFICIAL MASTERLIST OF BENEFICIARIES FLAGGED FOR REPLACEMENT";
  ws.getCell("A3").font = { name: "Arial", size: 11, bold: true };
  ws.getCell("A3").alignment = { horizontal: "center", vertical: "middle" };

  ws.mergeCells("A4:L4");
  ws.getCell("A4").value = `PROGRAM: ${program.programName.toUpperCase()} (${program.programCode}) | MUNICIPALITY: DINGALAN, AURORA`;
  ws.getCell("A4").font = { name: "Arial", size: 10, bold: true };
  ws.getCell("A4").alignment = { horizontal: "center", vertical: "middle" };

  ws.mergeCells("A5:L5");
  ws.getCell("A5").value = `SUMMARY: TOTAL FLAGGED: ${totalFlagged} | APPROVED BY ADMIN: ${totalApproved} | PENDING ASSESSMENT: ${totalPending} | EXPORT DATE: ${format(new Date(), "MMMM dd, yyyy HH:mm")}`;
  ws.getCell("A5").font = { name: "Arial", size: 9, italic: true };
  ws.getCell("A5").alignment = { horizontal: "center", vertical: "middle" };

  // Headers on Row 7
  const headers = [
    "ITEM #",
    "DESIGNATED #",
    "ORIGINAL BENEFICIARY NAME",
    "BARANGAY / SITIO",
    "REPLACEMENT BENEFICIARY (SUBSTITUTE)",
    "DECLARED DEPENDENT & RELATIONSHIP",
    "REASON FOR REPLACEMENT",
    "OFFICIAL REMARKS",
    "APPROVAL STATUS",
    "FIELD INITIATOR & DATE",
    "ASSESSED / APPROVED BY",
    "UPLOADED IDS",
  ];

  const headerRow = ws.getRow(7);
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0C3B6D" },
    };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = {
      top: { style: "thin", color: { argb: "FFCBD5E1" } },
      left: { style: "thin", color: { argb: "FFCBD5E1" } },
      bottom: { style: "medium", color: { argb: "FF0F172A" } },
      right: { style: "thin", color: { argb: "FFCBD5E1" } },
    };
  });
  headerRow.height = 28;

  // Insert Data Rows
  rows.forEach((r, idx) => {
    const rowNum = idx + 8;
    const row = ws.getRow(rowNum);

    row.getCell(1).value = idx + 1;
    row.getCell(2).value = r.designatedNumber;
    row.getCell(3).value = r.originalName;
    row.getCell(4).value = r.barangaySitio;
    row.getCell(5).value = r.replacementName;
    row.getCell(6).value = r.dependentInfo;
    row.getCell(7).value = r.reason;
    row.getCell(8).value = r.remarks;
    row.getCell(9).value = r.status === "APPROVED" ? "APPROVED" : r.status === "REJECTED" ? "REJECTED" : "PENDING APPROVAL";
    row.getCell(10).value = r.initiatorText;
    row.getCell(11).value = r.approverText;
    row.getCell(12).value = r.uploadedIdsText;

    row.font = { name: "Arial", size: 8.5 };
    row.alignment = { vertical: "middle" };

    row.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
    row.getCell(2).alignment = { horizontal: "center", vertical: "middle" };
    row.getCell(9).alignment = { horizontal: "center", vertical: "middle" };

    if (r.status === "APPROVED") {
      row.getCell(9).font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FF047857" } };
      row.getCell(8).font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FF047857" } };
    } else if (r.status === "PENDING") {
      row.getCell(9).font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FFB45309" } };
    } else {
      row.getCell(9).font = { name: "Arial", size: 8.5, bold: true, color: { argb: "FFBE123C" } };
    }

    if (idx % 2 === 1) {
      for (let c = 1; c <= 12; c++) {
        row.getCell(c).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF8FAFC" },
        };
      }
    }

    for (let c = 1; c <= 12; c++) {
      row.getCell(c).border = {
        top: { style: "thin", color: { argb: "FFE2E8F0" } },
        left: { style: "thin", color: { argb: "FFE2E8F0" } },
        bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        right: { style: "thin", color: { argb: "FFE2E8F0" } },
      };
    }

    row.height = 24;
  });

  const colWidths = [8, 14, 28, 22, 28, 28, 26, 32, 18, 24, 24, 22];
  colWidths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const startSignRow = rows.length + 10;

  ws.getCell(`B${startSignRow}`).value = "Prepared by:";
  ws.getCell(`B${startSignRow}`).font = { name: "Arial", size: 9, bold: true };
  ws.getCell(`B${startSignRow + 3}`).value = "PESO TECHNICAL STAFF / FIELD OFFICER";
  ws.getCell(`B${startSignRow + 3}`).font = { name: "Arial", size: 9, bold: true, underline: true };
  ws.getCell(`B${startSignRow + 4}`).value = "Public Employment Service Office";
  ws.getCell(`B${startSignRow + 4}`).font = { name: "Arial", size: 8, italic: true };

  ws.getCell(`F${startSignRow}`).value = "Reviewed & Verified by:";
  ws.getCell(`F${startSignRow}`).font = { name: "Arial", size: 9, bold: true };
  ws.getCell(`F${startSignRow + 3}`).value = "PESO MANAGER / COORDINATOR";
  ws.getCell(`F${startSignRow + 3}`).font = { name: "Arial", size: 9, bold: true, underline: true };
  ws.getCell(`F${startSignRow + 4}`).value = "LGU Dingalan, Aurora";
  ws.getCell(`F${startSignRow + 4}`).font = { name: "Arial", size: 8, italic: true };

  ws.getCell(`J${startSignRow}`).value = "Approved by:";
  ws.getCell(`J${startSignRow}`).font = { name: "Arial", size: 9, bold: true };
  ws.getCell(`J${startSignRow + 3}`).value = "HON. MUNICIPAL MAYOR";
  ws.getCell(`J${startSignRow + 3}`).font = { name: "Arial", size: 9, bold: true, underline: true };
  ws.getCell(`J${startSignRow + 4}`).value = "Head of Procuring Entity / LGU Dingalan";
  ws.getCell(`J${startSignRow + 4}`).font = { name: "Arial", size: 8, italic: true };

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}


function getColLetter(colIndex: number): string {
  let temp = "";
  let letter = "";
  while (colIndex > 0) {
    temp = String.fromCharCode(((colIndex - 1) % 26) + 65);
    letter = temp + letter;
    colIndex = Math.floor((colIndex - 1) / 26);
  }
  return letter;
}

