// End-to-end verification of batched server export + chunked client photo embedding.
// Synthetic in-memory data only; no live DB or external writes.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const ExcelJS = require("exceljs");
const JSZip = require("jszip");
const { PNG } = require("pngjs");

const makePng = (w, h, r, g, b) => {
  const img = new PNG({ width: w, height: h });
  for (let i = 0; i < img.data.length; i += 4) img.data.set([r, g, b, 255], i);
  return PNG.sync.write(img);
};

const samplePngBuf = makePng(64, 48, 30, 120, 210);
const samplePngDataUrl = "data:image/png;base64," + samplePngBuf.toString("base64");
const sampleJpegBuf = Buffer.from(
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAgABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD5yooor8PP5vCiiigD/9k=",
  "base64"
);
const sampleJpegDataUrl = "data:image/jpeg;base64," + sampleJpegBuf.toString("base64");

// Build 60 synthetic photos across 10 days (2 BEFORE, 2 DURING, 2 AFTER per day)
const photos = [];
const fileKeyMap = new Map();
const stages = ["BEFORE", "BEFORE", "DURING", "DURING", "AFTER", "AFTER"];
for (let day = 1; day <= 10; day++) {
  for (let s = 0; s < 6; s++) {
    const idx = (day - 1) * 6 + s + 1;
    const id = `photo-${String(idx).padStart(3, "0")}`;
    const isJpeg = idx % 2 === 0;
    fileKeyMap.set(id, isJpeg ? sampleJpegDataUrl : samplePngDataUrl);
    photos.push({
      id,
      programId: "prog-batch-3",
      workDayId: `wd-${day}`,
      workProgramItemId: null,
      barangay: "Aplaya",
      specificActivity: `[${stages[s]}] Desilting and clearing of canal`,
      workArea: `Purok ${day}`,
      status: "APPROVED",
      fileName: `${id}.${isJpeg ? "jpg" : "png"}`,
      capturedAt: new Date(`2026-12-${String(day).padStart(2, "0")}T08:00:00Z`),
      isPurged: false,
      latitude: 15.3886,
      longitude: 121.3968,
      workDay: { dayNumber: day, workDate: `2026-12-${String(day).padStart(2, "0")}` },
      workProgramItem: null,
    });
  }
}

const fixtureProgram = {
  id: "prog-batch-3",
  programCode: "BATCH 3",
  programName: "Emergency Employment Test",
  batchNumber: "3",
  requiredWorkDays: 10,
  startDate: "2026-12-01",
  endDate: "2026-12-10",
  municipality: "Dingalan",
  province: "Aurora",
  doleOffice: "DOLE Aurora Field Office",
  workDays: Array.from({ length: 10 }, (_, i) => ({
    id: `wd-${i + 1}`,
    dayNumber: i + 1,
    workDate: `2026-12-${String(i + 1).padStart(2, "0")}`,
  })),
  programBeneficiaries: [{ id: "pb-1", beneficiary: { barangay: "Aplaya" } }],
  tupadWorkPrograms: [
    {
      barangay: "Aplaya",
      items: Array.from({ length: 10 }, (_, i) => ({
        id: `wpi-${i + 1}`,
        dayNumber: i + 1,
        specificActivities: `Canal clearing day ${i + 1}`,
        area: `Purok ${i + 1}`,
        orderIndex: 0,
      })),
    },
  ],
  accomplishmentPhotos: photos,
  attendanceRecords: [],
};

let findFirstCount = 0;
let fileKeyFindManyCount = 0;
let sessionUser = { id: "admin-1", role: "PESO_ADMIN" };

const db = {
  program: {
    findUnique: async ({ where }) => (where.id === fixtureProgram.id ? fixtureProgram : null),
  },
  accomplishmentPhoto: {
    findFirst: async ({ where }) => {
      findFirstCount++;
      const p = photos.find((x) => x.id === where.id);
      return p ? { fileKey: fileKeyMap.get(p.id) } : null;
    },
    findMany: async ({ where, select }) => {
      const ids = where?.id?.in || [];
      const matched = photos.filter((p) => ids.includes(p.id) && !p.isPurged);
      if (select?.fileKey) {
        fileKeyFindManyCount++;
        return matched.map((p) => ({ id: p.id, fileKey: fileKeyMap.get(p.id) }));
      }
      return matched;
    },
    findUnique: async ({ where }) => {
      const p = photos.find((x) => x.id === where.id);
      return p ? { ...p, fileKey: fileKeyMap.get(p.id) } : null;
    },
  },
};

const cache = new Map();
function load(file) {
  const full = path.resolve(file);
  if (cache.has(full)) return cache.get(full);
  const exports = {};
  cache.set(full, exports);
  const code = ts.transpileModule(fs.readFileSync(full, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  vm.runInThisContext(`(function(require,exports,__dirname){${code}\n})`, { filename: full })(
    (name) => {
      if (name === "./prisma" || name === "@/lib/prisma") return { __esModule: true, default: db };
      if (name === "@/lib/auth") return { getCurrentUser: async () => sessionUser };
      if (name === "@/lib/audit") return { logAudit: async () => {} };
      if (name.startsWith("@/")) return load("src/" + name.slice(2) + ".ts");
      if (name.startsWith("./")) return load(path.join(path.dirname(full), name + ".ts"));
      return require(name);
    },
    exports,
    path.dirname(full)
  );
  return exports;
}

const { POST: exportPost } = load("src/app/api/v1/reports/export/route.ts");
const { POST: batchPost } = load("src/app/api/v1/photos/batch/route.ts");
const { GET: imageGet } = load("src/app/api/v1/photos/[id]/image/route.ts");
const { assembleAccomplishmentWorkbookClient } = load("src/lib/client-accomplishment-embed.ts");

const selectedPhotosPayload = photos.map((p, idx) => ({
  photoId: p.id,
  targetBarangay: "Aplaya",
  targetDayNumber: Math.floor(idx / 6) + 1,
  stage: stages[idx % 6],
  workArea: p.workArea,
  specificActivity: p.specificActivity,
}));

// 1. Test server-side batched export (60 photos)
findFirstCount = 0;
fileKeyFindManyCount = 0;
const serverRes = await exportPost(
  new Request("http://local.test/api/v1/reports/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "ACCOMPLISHMENT",
      programId: fixtureProgram.id,
      selectedBarangays: ["Aplaya"],
      selectedPhotos: selectedPhotosPayload,
    }),
  })
);
assert.equal(serverRes.status, 200);
assert.equal(serverRes.headers.get("x-peso-client-embed"), null);
assert.equal(findFirstCount, 0, "Batched server export must NOT run N+1 findFirst queries");
assert.equal(fileKeyFindManyCount, 5, "60 photos should load in 5 batched findMany chunks of 12");

const serverBuf = Buffer.from(await serverRes.arrayBuffer());
const serverBook = new ExcelJS.Workbook();
await serverBook.xlsx.load(serverBuf);
assert.deepEqual(serverBook.worksheets.map((s) => s.name), ["APLAYA COMPLETION", "APLAYA"]);
assert.equal(serverBook.getWorksheet("APLAYA").getImages().length, 60);
console.log("PASS 1: Server-side export batches 60 photos in 5 queries (0 findFirst) and produces valid 60-photo workbook.");

// 2. Test client-side chunked export end-to-end (including batch retry & single-photo fallback)
findFirstCount = 0;
fileKeyFindManyCount = 0;
const skeletonRes = await exportPost(
  new Request("http://local.test/api/v1/reports/export", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "ACCOMPLISHMENT",
      programId: fixtureProgram.id,
      selectedBarangays: ["Aplaya"],
      selectedPhotos: selectedPhotosPayload,
      clientEmbedPhotos: true,
    }),
  })
);
assert.equal(skeletonRes.status, 200);
assert.equal(skeletonRes.headers.get("x-peso-client-embed"), "1");
assert.equal(findFirstCount, 0, "Skeleton mode must fetch 0 fileKeys");
assert.equal(fileKeyFindManyCount, 0, "Skeleton mode must fetch 0 fileKeys");

const skeletonBlob = new Blob([await skeletonRes.arrayBuffer()]);
const skeletonZip = await JSZip.loadAsync(await skeletonBlob.arrayBuffer());
assert.ok(skeletonZip.file("_peso_photo_manifest.json"), "Skeleton must contain manifest");

// Wire global fetch to route to real batchPost and imageGet, intentionally failing batch #3 to test fallback!
const origFetch = globalThis.fetch;
let batchCallCount = 0;
let fallbackSingleCalls = 0;
let simulatedFailureId = "photo-013"; // First photo of 3rd batch (photos 13..18)
globalThis.fetch = async (url, init) => {
  const urlStr = String(url);
  if (urlStr === "/api/v1/photos/batch") {
    batchCallCount++;
    const parsed = JSON.parse(init.body);
    if (parsed.ids.includes(simulatedFailureId)) {
      return new Response(JSON.stringify({ error: "Simulated transient 500" }), { status: 500 });
    }
    return batchPost(
      new Request("http://local.test/api/v1/photos/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: init.body,
      })
    );
  }
  const singleMatch = urlStr.match(/^\/api\/v1\/photos\/([^/]+)\/image/);
  if (singleMatch) {
    fallbackSingleCalls++;
    const id = decodeURIComponent(singleMatch[1]);
    return imageGet(new Request(`http://local.test/api/v1/photos/${id}/image`), {
      params: { id },
    });
  }
  throw new Error("Unexpected fetch: " + urlStr);
};

let progressEvents = [];
try {
  const assembled = await assembleAccomplishmentWorkbookClient(skeletonBlob, (p) => {
    progressEvents.push(p);
  });
  assert.equal(assembled.embeddedSlots, 60, "All 60 photos must embed including fallback chunk");
  assert.equal(assembled.skippedSlots, 0);
  assert.equal(fallbackSingleCalls, 6, "Failed chunk of 6 must fall back cleanly to 6 single-image fetches");
  assert.ok(progressEvents.some((p) => p.phase === "photos" && p.completed === 60));
  assert.ok(progressEvents.some((p) => p.phase === "packing"));

  const finalBuf = Buffer.from(await assembled.blob.arrayBuffer());
  const finalZip = await JSZip.loadAsync(finalBuf);
  assert.equal(finalZip.file("_peso_photo_manifest.json"), null, "Manifest must be removed from final xlsx");
  assert.ok(finalZip.file("xl/media/bgTupad.jpeg"), "Watermark must remain intact");
  assert.ok(
    (await finalZip.file("xl/worksheets/sheet1.xml").async("string")).includes("legacyDrawingHF"),
    "VML watermark ref must remain intact"
  );

  const clientBook = new ExcelJS.Workbook();
  await clientBook.xlsx.load(finalBuf);
  assert.deepEqual(clientBook.worksheets.map((s) => s.name), ["APLAYA COMPLETION", "APLAYA"]);
  assert.equal(clientBook.getWorksheet("APLAYA").getImages().length, 60);
  assert.equal(clientBook.getWorksheet("APLAYA COMPLETION").getCell("A1").value, "TUPAD Completion Report");
  console.log("PASS 2: Chunked client-side embedding assembles 60 photos with progress, automatic single-photo fallback, and identical valid XLSX.");
} finally {
  globalThis.fetch = origFetch;
}

// 3. Test security & validation on POST /api/v1/photos/batch
sessionUser = null;
assert.equal(
  (await batchPost(new Request("http://local.test/api/v1/photos/batch", { method: "POST", body: JSON.stringify({ ids: ["photo-001"] }) }))).status,
  401
);
sessionUser = { id: "coord-1", role: "TUPAD_COORDINATOR" };
assert.equal(
  (await batchPost(new Request("http://local.test/api/v1/photos/batch", { method: "POST", body: JSON.stringify({ ids: ["photo-001"] }) }))).status,
  403
);
sessionUser = { id: "admin-1", role: "PESO_ADMIN" };
assert.equal(
  (await batchPost(new Request("http://local.test/api/v1/photos/batch", { method: "POST", body: JSON.stringify({ ids: [] }) }))).status,
  400
);
assert.equal(
  (
    await batchPost(
      new Request("http://local.test/api/v1/photos/batch", {
        method: "POST",
        body: JSON.stringify({ ids: Array.from({ length: 21 }, (_, i) => `id-${i}`) }),
      })
    )
  ).status,
  400
);
console.log("PASS 3: Batch photo endpoint enforces auth (401), permissions (403), and payload limits (400).");

// 4. Verify image endpoint caching headers
const imgRes = await imageGet(new Request("http://local.test/api/v1/photos/photo-001/image"), {
  params: { id: "photo-001" },
});
assert.equal(imgRes.status, 200);
assert.match(imgRes.headers.get("cache-control") || "", /max-age=3600/);
const versionedImgRes = await imageGet(new Request("http://local.test/api/v1/photos/photo-001/image?v=12345"), {
  params: { id: "photo-001" },
});
assert.equal(versionedImgRes.status, 200);
assert.match(versionedImgRes.headers.get("cache-control") || "", /immutable/);
console.log("PASS 4: Image route returns private cache headers to stop redundant DB thumbnail bursts.");
