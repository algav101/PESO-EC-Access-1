import ExcelJS from "exceljs";
import JSZip from "jszip";
import path from "path";
import { buildBarangayWorkProgramDays, completionBarangay } from "./accomplishment-work-schedule";
import type { CompletionReportOptions, ReportProgram } from "./completion-report-template";

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const attr = (xml: string, name: string) => xml.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] || "";
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const dateLabel = (raw?: string | null) => {
  const date = raw && /^\d{4}-\d{2}-\d{2}/.test(raw) ? new Date(raw.slice(0, 10) + "T00:00:00Z") : null;
  return date && !Number.isNaN(date.getTime()) ? new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date) : "";
};

function issuedLine(): string {
  const parts = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Manila" }).formatToParts(new Date());
  const part = (type: string) => parts.find(p => p.type === type)?.value || "";
  const day = Number(part("day"));
  const suffix = day % 100 >= 11 && day % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] || "th";
  return `Issued this ${day}${suffix} day of ${part("month")} ${part("year")}.`;
}

// Split long daily entries into printable continuation rows instead of clipping at Excel's height limit.
function reportRows(label: string, text: string, width: number) {
  const lines: { text: string; paragraph: number }[] = [];
  for (const [paragraphIndex, paragraph] of text.replace(/\r\n/g, "\n").split("\n").entries()) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && line.length + word.length + 1 > width) { lines.push({ text: line, paragraph: paragraphIndex }); line = ""; }
      line += (line ? " " : "") + word;
    }
    lines.push({ text: line, paragraph: paragraphIndex });
  }
  const rows = [];
  for (let i = 0; i < lines.length; i += 22) {
    const chunk = lines.slice(i, i + 22);
    // Estimate height using visual lines, but preserve only actual paragraph breaks.
    // Excel must be free to reflow the words when the user resizes a column.
    const content = chunk.map((line, index) => (index ? chunk[index - 1].paragraph === line.paragraph ? " " : "\n" : "") + line.text).join("");
    rows.push({ label: label + (i ? " (continued)" : ""), text: content, lines: chunk.length });
  }
  return rows;
}

async function summaryWorkbook(program: ReportProgram, barangays: string[], options: CompletionReportOptions): Promise<JSZip> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path.join(process.cwd(), "public/templates/tupad-completion-report.xlsx"));
  const selected = new Set(barangays.map(completionBarangay));
  const autoFitRows = new Map<string, Set<number>>();
  const edits = new Map(Object.entries(options.barangayEdits || {}).map(([key, value]) => [completionBarangay(key), value]));
  for (const sheet of [...book.worksheets]) {
    const key = completionBarangay(sheet.name);
    if (!selected.has(key)) { book.removeWorksheet(sheet.id); continue; }
    const edit = edits.get(key);
    const find = (pattern: RegExp) => {
      let match: ExcelJS.Cell | undefined;
      sheet.eachRow(row => row.eachCell(cell => { if (!match && cell.type !== ExcelJS.ValueType.Merge && pattern.test(cell.text)) match = cell; }));
      return match;
    };
    const photoSection = find(/^B\. Photo Documentation/);
    if (photoSection) {
      const cutRow = Number(photoSection.row);
      for (const ref of [...sheet.model.merges]) {
        if (Number(ref.match(/\d+/)?.[0]) >= cutRow) sheet.unMergeCells(ref);
      }
      // ExcelJS retains tail rows when spliceRows removes the final range.
      const endRow = sheet.rowCount;
      for (let row = cutRow; row <= endRow; row++) sheet.getRow(row).values = [];
    }

    const firstDay = find(/^Day 1\b/);
    if (!firstDay) throw new Error(`Missing daily completion table for ${sheet.name}.`);
    const firstRow = Number(firstDay.row), lastRow = firstRow + 9;
    const styles = Array.from({ length: 10 }, (_, i) => [1, 2, 3].map(col => clone(sheet.getRow(firstRow + i).getCell(col).style)));
    const colCWidth = options.layout?.colCWidth;
    sheet.getColumn(3).width = colCWidth && colCWidth >= 35 && colCWidth <= 120 ? colCWidth : 68;
    const charsPerLine = Math.floor(sheet.getColumn(3).width! * 0.92);
    const days = edit?.days?.length ? edit.days : buildBarangayWorkProgramDays(program, sheet.name).map(day => ({
      label: `Day ${day.dayNumber}${day.workDate ? ` (${dateLabel(day.workDate)})` : ""}`, text: day.accomplishment,
    }));
    const rows = days.flatMap(day => reportRows(day.label, day.text, charsPerLine));
    while (rows.length < 10) rows.push({ label: "", text: "", lines: 1 });
    const delta = rows.length - 10;
    const merges = [...sheet.model.merges];
    merges.forEach(ref => sheet.unMergeCells(ref));
    sheet.spliceRows(firstRow, 10, ...rows.map(row => [undefined, row.label, row.text]));
    rows.forEach((entry, i) => {
      const row = sheet.getRow(firstRow + i);
      [1, 2, 3].forEach(col => { row.getCell(col).style = clone(styles[Math.min(i, 9)][col - 1]); });
      row.getCell(3).alignment = { horizontal: options.layout?.textAlign || "left", vertical: "top", wrapText: true };
      row.getCell(2).alignment = { horizontal: "left", vertical: "top", wrapText: true };
      row.height = Math.max(39, entry.lines * 15 + 14);
    });
    merges.forEach(ref => sheet.mergeCells(ref.replace(/([A-Z]+)(\d+)/g, (_, col: string, value: string) => col + (Number(value) > lastRow ? Number(value) + delta : value))));

    const labeled = (address: string, label: string, value: string) => {
      const cell = sheet.getCell(address), original = cell.value;
      cell.value = original && typeof original === "object" && "richText" in original
        ? { richText: [{ text: label, font: original.richText[0]?.font }, { text: value, font: original.richText.at(-1)?.font }] }
        : label + value;
    };
    const barangay = barangays.find(b => completionBarangay(b) === key)!;
    const dates = program.workDays.map(day => day.workDate).filter(Boolean).sort();
    const period = [dateLabel(program.startDate || dates[0]), dateLabel(program.endDate || dates.at(-1))].filter(Boolean).join(" to ");
    const count = program.programBeneficiaries.filter(pb => completionBarangay(pb.beneficiary.barangay) === key).length;
    labeled("A4", "DOLE-Regional Office: ", edit?.doleOffice?.trim() || program.doleOffice?.trim() || "DOLE Aurora Field Office");
    labeled("A5", "Project Location: ", edit?.projectLocation?.trim() || `Brgy. ${barangay}, ${program.municipality}, ${program.province}`);
    labeled("A6", "No. of Beneficiaries: ", edit?.beneficiaryCount?.trim() || String(count));
    labeled("A7", "Period of Work: ", edit?.periodOfWork?.trim() || period);
    if (program.programCode) {
      sheet.mergeCells("A9:C9");
      sheet.getCell("A9").value = `TUPAD Work Program: ${program.programCode}${program.programName ? ` - ${program.programName}` : ""}`;
      sheet.getCell("A9").font = { name: "Arial", size: 10, italic: true };
      sheet.getCell("A9").alignment = { wrapText: true, vertical: "middle" };
      sheet.getRow(9).height = 30;
    }
    const issued = find(/Issued this/), signatory = find(/ALBERT D\. GAVIOLA/), title = find(/PESO Manager/);
    if (issued) issued.value = edit?.issuedLine?.trim() || issuedLine();
    if (signatory && edit?.signatoryName?.trim()) signatory.value = edit.signatoryName.trim();
    if (title && edit?.signatoryTitle?.trim()) title.value = edit.signatoryTitle.trim();
    let lastContentRow = 1;
    sheet.eachRow(row => { lastContentRow = row.number; });
    sheet.pageSetup = { ...sheet.pageSetup, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printArea: `A1:C${lastContentRow}`, printTitlesRow: `${firstRow - 1}:${firstRow - 1}` };
    sheet.name += " COMPLETION";
    autoFitRows.set(sheet.name, new Set(rows.map((_, index) => firstRow + index)));
  }
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  // Keep the estimated initial height as a cache, rather than a manual row-height override.
  const workbookXml = await zip.file("xl/workbook.xml")!.async("string");
  const rels = await zip.file("xl/_rels/workbook.xml.rels")!.async("string");
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*\/>/g)].map(match => [attr(match[0], "Id"), attr(match[0], "Target")]));
  for (const match of workbookXml.matchAll(/<sheet\b[^>]*\/>/g)) {
    const rows = autoFitRows.get(attr(match[0], "name"));
    const target = targets.get(attr(match[0], "r:id"));
    if (!rows || !target) continue;
    const file = target.startsWith("/") ? target.slice(1) : path.posix.normalize("xl/" + target);
    const xml = await zip.file(file)!.async("string");
    zip.file(file, xml.replace(/<row\b([^>]*\br="(\d+)"[^>]*)>/g, (original, attrs: string, number: string) => rows.has(Number(number))
      ? `<row${attrs.replace(/\s+customHeight="[^"]*"/g, "")} customHeight="0">`
      : original));
  }
  return zip;
}

/** Add the summary's styles without changing any existing photo style indices. */
function combineStyles(base: string, summary: string) {
  const sections = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}\\b[^>]*(?:\\/>|>[\\s\\S]*?<\\/${tag}>)`))?.[0];
  const content = (section?: string) => section && !section.endsWith("/>") ? section.replace(/^<[^>]*>/, "").replace(/<\/[^>]*>$/, "") : "";
  const offsets = new Map<string, number>();
  const numFormats = new Map<number, number>();
  let nextFormat = Math.max(163, ...[...base.matchAll(/numFmtId="(\d+)"/g)].map(m => Number(m[1]))) + 1;
  const sourceFormats = content(sections(summary, "numFmts")).replace(/numFmtId="(\d+)"/g, (_, id: string) => {
    const mapped = nextFormat++; numFormats.set(Number(id), mapped); return `numFmtId="${mapped}"`;
  });
  const addSection = (tag: string, appended: string, count: number) => {
    const current = sections(base, tag), originalCount = Number(current && attr(current, "count")) || 0;
    const replacement = `<${tag} count="${originalCount + count}">${content(current)}${appended}</${tag}>`;
    if (current) base = base.replace(current, replacement);
    else base = base.replace(/(<styleSheet\b[^>]*>)/, "$1" + replacement);
    return originalCount;
  };
  if (sourceFormats) addSection("numFmts", sourceFormats, numFormats.size);
  for (const tag of ["fonts", "fills", "borders", "cellStyleXfs", "cellXfs"]) {
    const source = sections(summary, tag);
    let appended = content(source);
    if (tag.endsWith("Xfs")) {
      for (const [attribute, section] of [["fontId", "fonts"], ["fillId", "fills"], ["borderId", "borders"], ["xfId", "cellStyleXfs"]]) {
        appended = appended.replace(new RegExp(`\\b${attribute}="(\\d+)"`, "g"), (_, id: string) => `${attribute}="${Number(id) + (offsets.get(section) || 0)}"`);
      }
      appended = appended.replace(/\bnumFmtId="(\d+)"/g, (_, id: string) => `numFmtId="${numFormats.get(Number(id)) ?? id}"`);
    }
    offsets.set(tag, addSection(tag, appended, Number(source && attr(source, "count")) || 0));
  }
  return { xml: base, cellOffset: offsets.get("cellXfs") || 0 };
}

/** Keep native photo DrawingML, VML watermark, printer settings and layout intact. */
export async function appendCompletionReportSheets(zip: JSZip, program: ReportProgram, barangays: string[], options: CompletionReportOptions) {
  const summary = await summaryWorkbook(program, barangays, options);
  const styles = combineStyles(await zip.file("xl/styles.xml")!.async("string"), await summary.file("xl/styles.xml")!.async("string"));
  zip.file("xl/styles.xml", styles.xml);
  const shared = summary.file("xl/sharedStrings.xml");
  const strings = shared ? [...(await shared.async("string")).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => m[1]) : [];
  let workbook = await zip.file("xl/workbook.xml")!.async("string");
  let relationships = await zip.file("xl/_rels/workbook.xml.rels")!.async("string");
  let types = await zip.file("[Content_Types].xml")!.async("string");
  const sourceWorkbook = await summary.file("xl/workbook.xml")!.async("string");
  const sourceRels = await summary.file("xl/_rels/workbook.xml.rels")!.async("string");
  const sourceTargets = new Map([...sourceRels.matchAll(/<Relationship\b[^>]*\/>/g)].map(m => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const sourceSheets = [...sourceWorkbook.matchAll(/<sheet\b[^>]*\/>/g)].map(m => m[0]);
  const photoSheets = [...workbook.matchAll(/<sheet\b[^>]*\/>/g)].map(m => m[0]);
  const outputSheets: string[] = [], outputNames: string[] = [], addedNames: string[] = [];
  for (let i = 0; i < barangays.length; i++) {
    const source = sourceSheets[i];
    const sourceTarget = sourceTargets.get(attr(source, "r:id"));
    if (!sourceTarget) throw new Error("Completion worksheet relationship is missing.");
    const sourcePath = sourceTarget.startsWith("/") ? sourceTarget.slice(1) : path.posix.normalize("xl/" + sourceTarget);
    const summarySheetNumber = barangays.length + i + 1;
    const targetPath = `xl/worksheets/sheet${summarySheetNumber}.xml`;
    let xml = await summary.file(sourcePath)!.async("string");
    xml = xml.replace(/<c\b([^>]*\bt="s"[^>]*)><v>(\d+)<\/v><\/c>/g, (_, attrs: string, index: string) => `<c${attrs.replace(/\bt="s"/, 't="inlineStr"')}><is>${strings[Number(index)] || "<t/>"}</is></c>`);
    xml = xml.replace(/\bs="(\d+)"/g, (_, id: string) => `s="${Number(id) + styles.cellOffset}"`);
    xml = xml.replace(/\bstyle="(\d+)"/g, (_, id: string) => `style="${Number(id) + styles.cellOffset}"`);
    xml = xml.replace(/\s+tabSelected="[^"]*"/g, "");
    if (i === 0) xml = xml.replace(/<sheetView\b/, '<sheetView tabSelected="1"');
    zip.file(targetPath, xml);
    const name = `${barangays[i].toUpperCase()} COMPLETION`, rId = `rIdCompletion${i + 1}`;
    outputNames.push(name, barangays[i].toUpperCase());
    outputSheets.push(`<sheet name="${escapeXml(name)}" sheetId="${barangays.length + i + 1}" r:id="${rId}"/>`, photoSheets[i]);
    relationships = relationships.replace("</Relationships>", `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${summarySheetNumber}.xml"/></Relationships>`);
    types = types.replace("</Types>", `<Override PartName="/${targetPath}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
    // This template contains only text/styles; no sheet-level assets need importing.
    const sheetRels = path.posix.join(path.posix.dirname(sourcePath), "_rels", path.posix.basename(sourcePath) + ".rels");
    if (summary.file(sheetRels)) throw new Error("Unexpected completion template worksheet assets.");
    const names = [...sourceWorkbook.matchAll(/<definedName\b[^>]*>[\s\S]*?<\/definedName>/g)].map(m => m[0]);
    addedNames.push(...names.filter(n => Number(attr(n, "localSheetId")) === i).map(n => n.replace(/localSheetId="\d+"/, `localSheetId="${2 * i}"`)));
    const photoPath = `xl/worksheets/sheet${i + 1}.xml`;
    zip.file(photoPath, (await zip.file(photoPath)!.async("string")).replace(/\s+tabSelected="[^"]*"/g, ""));
  }
  workbook = workbook.replace(/<sheets>[\s\S]*?<\/sheets>/, `<sheets>${outputSheets.join("")}</sheets>`);
  workbook = workbook.replace(/localSheetId="(\d+)"/g, (_, id: string) => `localSheetId="${2 * Number(id) + 1}"`);
  workbook = workbook.replace("</definedNames>", addedNames.join("") + "</definedNames>");
  zip.file("xl/workbook.xml", workbook);
  zip.file("xl/_rels/workbook.xml.rels", relationships);
  zip.file("[Content_Types].xml", types);
  let app = await zip.file("docProps/app.xml")!.async("string");
  app = app.replace(/(<vt:i4>)\d+(<\/vt:i4>)/, `$1${outputNames.length}$2`);
  app = app.replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/, `<TitlesOfParts><vt:vector size="${outputNames.length}" baseType="lpstr">${outputNames.map(n => `<vt:lpstr>${escapeXml(n)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts>`);
  zip.file("docProps/app.xml", app);
}
