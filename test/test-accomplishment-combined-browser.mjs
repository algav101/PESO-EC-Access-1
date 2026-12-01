// UI/download integration with synthetic API fixtures only.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), ExcelJS = require("exceljs");
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = require("../node_modules/.cache/ocr-browser-tools/node_modules/playwright")); }
const base = process.env.OCR_TEST_URL || "http://127.0.0.1:3000";
const programs = ["a", "b"].map(id => ({ id, programCode: "BATCH " + id.toUpperCase(), programName: "Synthetic TUPAD Work Program", workDays: [] }));
const fixture = fs.readFileSync("node_modules/.cache/accomplishment-combined-review/synthetic-combined.xlsx");
let exportPayload;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
await context.addCookies([{ name: "tupad_auth_token", value: "synthetic-only", url: base }, { name: "peso_landing_visited", value: "1", url: base }]);
await context.route(/^https?:\/\/(?!127\.0\.0\.1(?=[:/])|localhost(?=[:/]))/, route => route.abort());
await context.route("**/api/**", async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.pathname === "/api/v1/reports/export") {
    assert.equal(request.method(), "POST"); exportPayload = request.postDataJSON();
    return route.fulfill({ contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers: { "Content-Disposition": 'attachment; filename="synthetic-combined.xlsx"' }, body: fixture });
  }
  if (url.pathname === "/api/v1/sync/push") return route.fulfill({ status: 401, json: { error: "Synthetic session" } });
  assert.equal(request.method(), "GET", "Previewing must not write records");
  if (url.pathname.endsWith("/reports")) return route.fulfill({ status: 404, json: { error: "Unrelated reports omitted" } });
  let data = { programs, workPrograms: [], beneficiaries: [], slots: [] };
  if (url.pathname === "/api/v1/auth/me") data = { authenticated: true, user: { id: "synthetic-admin", role: "PESO_ADMIN", username: "synthetic", fullName: "Synthetic Admin" } };
  if (url.pathname === "/api/v1/photos") data = { photos: [] };
  if (url.pathname === "/api/v1/reports/accomplishment-preview") {
    const id = url.searchParams.get("programId");
    if (id === "a") await new Promise(resolve => setTimeout(resolve, 150));
    data = { program: { ...programs.find(p => p.id === id), workDays: [] }, barangays: { Aplaya: {
      barangayHeader: "BRGY. APLAYA, DINGALAN, AURORA.", doleOffice: "Synthetic DOLE Office", projectLocation: "Brgy. Aplaya, Dingalan, Aurora", beneficiaryCount: "1", periodOfWork: "December 1 to 2, 2026", issuedLine: "Issued for synthetic review.", signatoryName: "SYNTHETIC SIGNATORY", signatoryTitle: "Synthetic PESO Manager",
      days: [{ dayNumber: 1, label: "Day 1 - December 1, 2026", text: "BATCH " + id.toUpperCase() + " EXCLUSIVE work plan activity" }],
    } } };
  }
  return route.fulfill({ json: data });
});
try {
  const page = await context.newPage(); page.setDefaultTimeout(30000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto(base + "/reports", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Choose Photos & Configure Export" }).click();
  await page.getByRole("button", { name: "Only Aplaya", exact: true }).click();
  await page.getByRole("button", { name: "2. Preview & Arrange Excel (Texts & Photos)" }).click();
  const activity = page.getByRole("textbox", { name: "Day 1 actual accomplishment", exact: true });
  await activity.waitFor();
  assert.match(await activity.inputValue(), /BATCH A EXCLUSIVE/);
  await activity.fill("EDITED COMPLETION TEXT");
  await page.getByRole("textbox", { name: "Signatory Name", exact: true }).fill("EDITED SIGNATORY");
  await page.getByRole("button", { name: "Photo Documentation", exact: true }).click();
  await page.getByRole("button", { name: "Completion Report", exact: true }).click();
  assert.equal(await activity.inputValue(), "EDITED COMPLETION TEXT");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^Export Excel/ }).click()]);
  assert.equal(exportPayload.programId, "a");
  assert.deepEqual(exportPayload.selectedBarangays, ["Aplaya"]);
  assert.equal(exportPayload.barangayEdits.Aplaya.days[0].text, "EDITED COMPLETION TEXT");
  assert.equal(exportPayload.barangayEdits.Aplaya.signatoryName, "EDITED SIGNATORY");
  const book = new ExcelJS.Workbook(); await book.xlsx.readFile(await download.path());
  assert.deepEqual(book.worksheets.map(s => s.name), ["APLAYA COMPLETION", "APLAYA"]);
  const target = page.locator("select").filter({ has: page.locator('option[value="b"]') }).first();
  await target.selectOption("b");
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Day 1 actual accomplishment"]')?.value.includes("BATCH B EXCLUSIVE"));
  // An older response must not replace the newly selected batch's preview.
  await target.selectOption("a"); await target.selectOption("b");
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Day 1 actual accomplishment"]')?.value.includes("BATCH B EXCLUSIVE"));
  await page.waitForTimeout(250);
  assert.match(await activity.inputValue(), /BATCH B EXCLUSIVE/);
  fs.mkdirSync("node_modules/.cache/accomplishment-combined-review", { recursive: true });
  await page.screenshot({ path: "node_modules/.cache/accomplishment-combined-review/preview.png" });
  assert.deepEqual(errors, []);
  console.log("PASS: PESO Admin edits completion details, switches between both previews, downloads paired sheets, and changes batches without stale preview data.");
} finally { await context.close(); await browser.close(); }
