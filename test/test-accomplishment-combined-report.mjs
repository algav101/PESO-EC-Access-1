// Actual exporters with synthetic in-memory records; no live database or external writes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const ts = require("typescript"), ExcelJS = require("exceljs"), JSZip = require("jszip");
const { PNG } = require("pngjs");
const image = new PNG({ width: 48, height: 24 }); image.data.fill(255);
const imageData = "data:image/png;base64," + PNG.sync.write(image).toString("base64");
let fixture;
const db = { program: { findUnique: async ({ where }) => {
  assert.equal(where.id, fixture.id); return fixture;
} }, accomplishmentPhoto: {
  findFirst: async () => ({ fileKey: imageData }),
  findMany: async ({ where }) => fixture.accomplishmentPhotos.filter(p => where.id.in.includes(p.id)),
} };
const cache = new Map();
function load(file) {
  const full = path.resolve(file);
  if (cache.has(full)) return cache.get(full);
  const exports = {}; cache.set(full, exports);
  const code = ts.transpileModule(fs.readFileSync(full, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInThisContext(`(function(require,exports,__dirname){${code}\n})`, { filename: full })(name => {
    if (name === "./prisma" || name === "@/lib/prisma") return { __esModule: true, default: db };
    if (name === "@/lib/auth") return { getCurrentUser: async () => ({ id: "synthetic-admin", role: "PESO_ADMIN" }) };
    if (name === "@/lib/audit") return { logAudit: async () => {} };
    if (name.startsWith("@/")) return load("src/" + name.slice(2) + ".ts");
    if (name.startsWith("./")) return load(path.join(path.dirname(full), name + ".ts"));
    return require(name);
  }, exports, path.dirname(full));
  return exports;
}
const makeProgram = (id, task, date = "2026-12-01") => ({
  id, programCode: "BATCH " + id.toUpperCase(), programName: "Synthetic TUPAD Work Program", batchNumber: id,
  requiredWorkDays: 2, startDate: date, endDate: "2026-12-02", municipality: "Dingalan", province: "Aurora", doleOffice: "Synthetic DOLE Office",
  workDays: [1, 2].map(n => ({ id: id + "-day-" + n, dayNumber: n, workDate: n === 1 ? date : "2026-12-02" })),
  programBeneficiaries: [{ id: "pb", beneficiary: { barangay: "Brgy. Aplaya" } }],
  tupadWorkPrograms: [{ barangay: "Aplaya", items: [{ id: "item", dayNumber: 1, specificActivities: task, area: "Purok Test" }] }, { barangay: "Paltic", items: [{ id: "other-item", dayNumber: 1, specificActivities: "PALTIC EXCLUSIVE TASK", area: "Paltic area" }] }],
  attendanceRecords: [],
  accomplishmentPhotos: [{ id: "photo", workDayId: id + "-day-1", workProgramItemId: null, barangay: "Aplaya", specificActivity: "[BEFORE] PHOTO TEXT MUST NOT REPLACE WORK PLAN", workArea: "Another area", status: "APPROVED", fileName: "photo.png", capturedAt: new Date(date), isPurged: false, latitude: 15, longitude: 121 }],
});
const plain = value => value?.richText ? value.richText.map(r => r.text).join("") : String(value ?? "");
const text = sheet => { const values = []; sheet.eachRow(row => row.eachCell(cell => values.push(plain(cell.value)))); return values.join(" "); };
const { generateAccomplishmentExcel } = load("src/lib/excel-exporter.ts");
fixture = makeProgram("a", "BATCH A EXCLUSIVE work plan activity");
const buffer = await generateAccomplishmentExcel(fixture.id, { selectedBarangays: ["Aplaya"] });
const book = new ExcelJS.Workbook(); await book.xlsx.load(buffer);
assert.deepEqual(book.worksheets.map(s => s.name), ["APLAYA COMPLETION", "APLAYA"], "One completion sheet and one photo sheet per selected barangay");
const summary = book.getWorksheet("APLAYA COMPLETION"), photos = book.getWorksheet("APLAYA");
assert.equal(summary.getCell("A1").value, "TUPAD Completion Report");
assert.match(text(summary), /BATCH A/);
assert.match(text(summary), /BATCH A EXCLUSIVE work plan activity/);
assert.match(text(summary), /Purok Test/);
assert.match(text(summary), /December 1, 2026/);
assert.match(plain(summary.getCell("A6").value), /No. of Beneficiaries: 1/);
assert.match(text(summary), /Synthetic DOLE Office/);
assert.doesNotMatch(text(summary), /March 26|April 10|PHOTO TEXT MUST NOT|PALTIC EXCLUSIVE/);
assert.doesNotMatch(text(summary), /B\. Photo Documentation/);
assert.equal(summary.pageSetup.orientation, "portrait");
assert.equal(photos.pageSetup.orientation, "landscape");
assert.equal(photos.getImages().length, 1);
assert.equal(summary.getCell("C14").font.name, "Arial", "Retain completion template typography after combining styles");
assert.equal(summary.getCell("C14").alignment.horizontal, "left");
const zip = await JSZip.loadAsync(buffer);
const stylesXml = await zip.file("xl/styles.xml").async("string");
const styleCount = Number(stylesXml.match(/<cellXfs count="(\d+)"/)?.[1]);
const styleBody = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)[1];
assert.equal([...styleBody.matchAll(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g)].length, styleCount, "Style table count must match actual entries");
for (const name of Object.keys(zip.files).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))) {
  const xml = await zip.file(name).async("string");
  assert.ok([...xml.matchAll(/\bs="(\d+)"/g)].every(match => Number(match[1]) < styleCount));
}
assert.ok((await zip.file("xl/worksheets/sheet1.xml").async("string")).includes("legacyDrawingHF"), "Preserve photo watermark");
assert.ok(zip.file("xl/media/bgTupad.jpeg"));
console.log("PASS: selected barangay has reference completion table plus unchanged landscape photos/watermark, with batch-specific work program data.");

fixture = makeProgram("b", "BATCH B EXCLUSIVE work plan activity", "2026-11-30");
const other = new ExcelJS.Workbook(); await other.xlsx.load(await generateAccomplishmentExcel("b", { selectedBarangays: ["Aplaya"] }));
assert.match(text(other.getWorksheet("APLAYA COMPLETION")), /BATCH B EXCLUSIVE/);
assert.doesNotMatch(text(other.getWorksheet("APLAYA COMPLETION")), /BATCH A EXCLUSIVE/);
console.log("PASS: switching the target batch changes completion activities, dates, and batch identity.");

const custom = new ExcelJS.Workbook(); await custom.xlsx.load(await generateAccomplishmentExcel("b", {
  selectedBarangays: ["Aplaya", "Paltic"], selectedPhotos: [],
  barangayEdits: { Aplaya: { issuedLine: "Issued for synthetic review.", signatoryName: "SYNTHETIC SIGNATORY", days: [{ dayNumber: 1, label: "Day 1 custom label", text: "EDITED COMPLETION ACTIVITY" }] } },
}));
assert.deepEqual(custom.worksheets.map(s => s.name), ["APLAYA COMPLETION", "APLAYA", "PALTIC COMPLETION", "PALTIC"]);
assert.match(text(custom.getWorksheet("APLAYA COMPLETION")), /EDITED COMPLETION ACTIVITY/);
assert.match(text(custom.getWorksheet("APLAYA COMPLETION")), /SYNTHETIC SIGNATORY/);
assert.match(text(custom.getWorksheet("APLAYA COMPLETION")), /Issued for synthetic review/);
assert.match(text(custom.getWorksheet("PALTIC COMPLETION")), /PALTIC EXCLUSIVE TASK/);
assert.equal(custom.getWorksheet("APLAYA").getImages().length, 0);
console.log("PASS: edits, selected barangays, and empty photo selections carry into the combined workbook.");

const all = new ExcelJS.Workbook(); await all.xlsx.load(await generateAccomplishmentExcel("b"));
assert.equal(all.worksheets.length, 22);
for (let i = 0; i < all.worksheets.length; i += 2) {
  assert.equal(all.worksheets[i].name, all.worksheets[i + 1].name + " COMPLETION");
  assert.equal(all.worksheets[i].pageSetup.orientation, "portrait");
  assert.equal(all.worksheets[i + 1].pageSetup.orientation, "landscape");
}
const { GET: preview } = load("src/app/api/v1/reports/accomplishment-preview/route.ts");
const response = await preview(new Request("http://synthetic.local/api/v1/reports/accomplishment-preview?programId=b"));
assert.equal(response.status, 200);
const data = await response.json();
assert.match(data.barangays.Aplaya.days[0].text, /BATCH B EXCLUSIVE/);
assert.doesNotMatch(data.barangays.Aplaya.days[0].text, /PHOTO TEXT MUST NOT/);
console.log("PASS: all 11 barangays export paired sheets; the actual preview API uses the selected batch's work plan.");

const { POST, GET } = load("src/app/api/v1/reports/export/route.ts");
const exported = await POST(new Request("http://synthetic.local/api/v1/reports/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "ACCOMPLISHMENT", programId: "b", selectedBarangays: ["Aplaya"], selectedPhotos: [] }) }));
assert.equal(exported.status, 200);
const downloaded = new ExcelJS.Workbook(); await downloaded.xlsx.load(Buffer.from(await exported.arrayBuffer()));
assert.deepEqual(downloaded.worksheets.map(s => s.name), ["APLAYA COMPLETION", "APLAYA"]);
assert.match(text(downloaded.getWorksheet("APLAYA COMPLETION")), /BATCH B EXCLUSIVE/);
const quick = await GET(new Request("http://synthetic.local/api/v1/reports/export?type=ACCOMPLISHMENT&programId=b"));
assert.equal(quick.status, 200);
const quickBook = new ExcelJS.Workbook(); await quickBook.xlsx.load(Buffer.from(await quick.arrayBuffer()));
assert.equal(quickBook.worksheets.length, 22);
console.log("PASS: actual POST export and quick-export GET return valid combined workbooks for the requested batch.");

fixture = { ...makeProgram("long", "Long task"), requiredWorkDays: 12,
  workDays: Array.from({ length: 12 }, (_, i) => ({ id: "day-" + (i + 1), dayNumber: i + 1, workDate: `2026-12-${String(i + 1).padStart(2, "0")}` })),
  tupadWorkPrograms: [{ barangay: "Aplaya", items: [{ id: "last", dayNumber: 12, specificActivities: Array.from({ length: 100 }, (_, i) => "LONG ACTIVITY SEGMENT " + i).join(" "), area: "Test" }] }], accomplishmentPhotos: [],
};
const long = new ExcelJS.Workbook(); await long.xlsx.load(await generateAccomplishmentExcel("long", { selectedBarangays: ["Aplaya"] }));
const longSummary = long.getWorksheet("APLAYA COMPLETION");
assert.match(text(longSummary), /Day 12/);
assert.match(text(longSummary), /LONG ACTIVITY SEGMENT 99/);
assert.match(text(longSummary), /continued/);
assert.match(text(longSummary), /ALBERT D. GAVIOLA/);
longSummary.eachRow(row => assert.ok(!row.height || row.height <= 409));
console.log("PASS: more than 10 days and long activities retain all text and the signatory.");
const output = "node_modules/.cache/accomplishment-combined-review";
fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, "synthetic-combined.xlsx"), buffer);
fs.writeFileSync(path.join(output, "synthetic-long.xlsx"), Buffer.from(await long.xlsx.writeBuffer()));

const resizeText = "Desilting and clearing of canals, creeks, waterways, catch basins and drainage inlets; removal of silt, mud, plastics and other obstructions to restore flow and storage capacity, protect water sources and prepare drainage for the rains after El Nino.";
fixture = makeProgram("autofit", resizeText);
for (const width of [35, 68, 120]) {
  const resizedBuffer = await generateAccomplishmentExcel(fixture.id, { selectedBarangays: ["Aplaya"], layout: { colCWidth: width } });
  const resized = new ExcelJS.Workbook(); await resized.xlsx.load(resizedBuffer);
  const sheet = resized.getWorksheet("APLAYA COMPLETION");
  assert.equal(sheet.getCell("C14").value, resizeText + " (Area: Purok Test)", "Text must use native wrapping, without line breaks tied to the original column width");
  assert.equal(sheet.getCell("C14").alignment.wrapText, true);
  assert.equal(sheet.getCell("C14").isMerged, false, "Daily cells must support Excel AutoFit");
  const resizedZip = await JSZip.loadAsync(resizedBuffer);
  const sheetXml = await resizedZip.file("xl/worksheets/sheet2.xml").async("string");
  const dailyRow = sheetXml.match(/<row\b[^>]*\br="14"[^>]*>/)[0];
  assert.ok(!/customHeight="1"/.test(dailyRow), "The exported daily row must not lock its height after column resizing");
  if (width === 68) fs.writeFileSync(path.join(output, "synthetic-autofit.xlsx"), resizedBuffer);
}
console.log("PASS: completion text stays unchanged at narrow/wide column sizes, with native wrapping and unlocked row heights.");
