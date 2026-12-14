// Synthetic browser integration: all API calls are intercepted; no live data is changed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = require("../node_modules/.cache/ocr-browser-tools/node_modules/playwright")); }
const base = process.env.OCR_TEST_URL || "http://127.0.0.1:3000";
const testRole = process.env.PHOTO_TEST_ROLE || "PESO_ADMIN";
const programs = ["a", "b"].map(id => ({ id, programCode: "Batch " + id.toUpperCase(), programName: "Synthetic Program " + id, workDays: [] }));
const photo = (id, programId, barangay, dayNumber, specificActivity) => ({
  id, programId, barangay, specificActivity, status: "APPROVED", uploadedAt: "2026-12-01T00:00:00Z",
  program: programs.find(p => p.id === programId), workDay: { dayNumber },
  imageUrl: `/api/v1/photos/${id}/image`, uploadedBy: { fullName: "Synthetic Documentor" },
});
const photos = [photo("a-photo", "a", "Aplaya", 1, "[BEFORE] Alpha garden"), photo("b-photo", "b", "Aplaya", 2, "[DURING] Beta canal"), photo("paltic-photo", "b", "Paltic", 1, "[AFTER] Paltic road")];
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
const errors = [], requests = [];
let deleteAttempts = 0;
let moveAttempts = 0;
await context.addCookies([{ name: "tupad_auth_token", value: "synthetic-only", url: base }, { name: "peso_landing_visited", value: "1", url: base }]);
await context.route(/^https?:\/\/(?!127\.0\.0\.1(?=[:/])|localhost(?=[:/]))/, route => route.abort());
await context.route("**/api/**", async route => {
  const request = route.request(), url = new URL(request.url());
  requests.push({ path: url.pathname, query: url.search, method: request.method() });
  if (url.pathname === "/api/v1/sync/push") return route.fulfill({ status: 401, json: { error: "Synthetic session: preserve local queue" } });
  if (request.method() === "POST" && url.pathname === "/api/v1/photos/move") {
    const { ids, programId } = request.postDataJSON();
    assert.deepEqual([...ids].sort(), ["a-photo", "second-photo"]);
    assert.equal(programId, "b");
    if (++moveAttempts === 1) return route.fulfill({ status: 409, json: { error: "Selection changed. Try again." } });
    for (const p of photos.filter(p => ids.includes(p.id))) Object.assign(p, { programId, program: programs[1] });
    return route.fulfill({ json: { count: ids.length } });
  }
  if (request.method() === "DELETE" && url.pathname === "/api/v1/photos") {
    assert.deepEqual([...url.searchParams], [["id", "b-photo"]]);
    deleteAttempts++;
    if (deleteAttempts === 1) return route.fulfill({ status: 503, json: { error: "Could not delete the photo." } });
    photos.splice(photos.findIndex(p => p.id === "b-photo"), 1);
    return route.fulfill({ json: { success: true, count: 1 } });
  }
  assert.equal(request.method(), "GET", "Gallery browsing must not write to the server");
  let data = {};
  if (url.pathname === "/api/v1/auth/me") data = { authenticated: true, user: { id: "synthetic-user", role: testRole, fullName: "Synthetic User", username: "synthetic" } };
  else if (url.pathname === "/api/v1/programs") data = { programs };
  else if (url.pathname === "/api/v1/users") data = { users: [] };
  else if (url.pathname.endsWith("/work-program")) {
    const id = url.pathname.split("/").at(-2);
    assert.notEqual(id, "ALL", "ALL is a gallery scope, not a real program");
    data = { workPrograms: [{ id: "wp-" + id, barangay: "Aplaya", items: [{ id: "item-" + id, dayNumber: id === "a" ? 1 : 2, specificActivities: id === "a" ? "Alpha scheduled task" : "Beta scheduled task", area: "Synthetic area" }] }] };
  } else if (url.pathname === "/api/v1/photos") {
    const programId = url.searchParams.get("programId"), barangay = url.searchParams.get("barangay");
    data = { photos: photos.filter(p => (programId === "ALL" || p.programId === programId) && (!barangay || barangay === "ALL" || p.barangay === barangay)) };
  } else if (url.pathname.endsWith("/image")) return route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64") });
  return route.fulfill({ json: data });
});
try {
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(base + "/field/photos", { waitUntil: "networkidle" });
  const program = page.getByRole("combobox").nth(0), barangay = page.getByRole("combobox").nth(1), day = page.getByRole("combobox").nth(2), phase = page.getByRole("combobox").nth(3), activity = page.getByRole("combobox").nth(4);
  await page.getByText("[BEFORE] Alpha garden", { exact: true }).waitFor();
  assert.equal(await program.inputValue(), "a", "Keep the existing initial program selection");
  await program.selectOption({ label: "All Programs" });
  await page.getByText("[DURING] Beta canal", { exact: true }).waitFor();
  await page.getByText("[AFTER] Paltic road", { exact: true }).waitFor();
  assert.ok(await page.getByRole("button", { name: "Upload from Computer / Files" }).isDisabled());
  assert.ok(await page.getByRole("button", { name: "Snap Live Camera" }).isDisabled());
  await barangay.selectOption("Aplaya");
  await page.getByText("[AFTER] Paltic road", { exact: true }).waitFor({ state: "hidden" });
  await page.getByText("[BEFORE] Alpha garden", { exact: true }).waitFor();
  await page.getByText("[DURING] Beta canal", { exact: true }).waitFor();
  await activity.locator('option[value="alpha scheduled task"]').waitFor({ state: "attached" });
  await activity.locator('option[value="beta scheduled task"]').waitFor({ state: "attached" });
  await day.selectOption("2");
  await page.getByText("[BEFORE] Alpha garden", { exact: true }).waitFor({ state: "hidden" });
  await page.getByText("[DURING] Beta canal", { exact: true }).waitFor();
  await day.selectOption("ALL");
  await phase.selectOption("BEFORE");
  await page.getByText("[DURING] Beta canal", { exact: true }).waitFor({ state: "hidden" });
  await phase.selectOption("ALL");
  await activity.selectOption("beta canal");
  await page.getByText("[BEFORE] Alpha garden", { exact: true }).waitFor({ state: "hidden" });
  await activity.selectOption("ALL");
  // Pending photos from both programs must also appear in the combined barangay view.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open("TupadOfflineDB_Dingalan"); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    await new Promise((resolve, reject) => {
      const tx = db.transaction("offlineQueue", "readwrite");
      for (const [id, programId, barangay] of [["local-a", "a", "Aplaya"], ["local-b", "b", "Aplaya"], ["local-paltic", "b", "Paltic"]]) {
        tx.objectStore("offlineQueue").add({ clientTransactionId: id, deviceId: "synthetic", entityType: "PHOTO", operation: "CREATE", status: "CONFLICT", retryCount: 0, createdAt: "2026-12-01T00:00:00Z", payload: { programId, barangay, workDayNumber: 1, specificActivity: "[DURING] " + id, photoData: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=" } });
      }
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    db.close();
    window.dispatchEvent(new Event("tupad-photos-updated"));
  });
  await page.getByText("[DURING] local-a", { exact: true }).waitFor();
  await page.getByText("[DURING] local-b", { exact: true }).waitFor();
  assert.equal(await page.getByText("[DURING] local-paltic", { exact: true }).count(), 0);
  await program.selectOption("b");
  await page.getByText("[DURING] local-a", { exact: true }).waitFor({ state: "hidden" });
  await page.getByText("[DURING] local-b", { exact: true }).waitFor();
  await page.getByText("[BEFORE] Alpha garden", { exact: true }).waitFor({ state: "hidden" });
  assert.ok(await page.getByRole("button", { name: "Upload from Computer / Files" }).isEnabled());
  assert.ok(requests.some(r => r.path === "/api/v1/photos" && r.query.includes("programId=ALL") && r.query.includes("barangay=Aplaya")));
  const deleteButton = page.getByRole("button", { name: "Delete Photo", exact: true });
  if (["PESO_ADMIN", "DOMAIN_MASTER"].includes(testRole)) {
    assert.equal(await deleteButton.count(), 1, "Only the uploaded photo has a delete action");
    page.once("dialog", dialog => dialog.dismiss());
    await deleteButton.click();
    assert.equal(deleteAttempts, 0);
    page.once("dialog", dialog => dialog.accept());
    await deleteButton.click();
    await page.getByText("Could not delete the photo.", { exact: true }).waitFor();
    await page.getByText("[DURING] Beta canal", { exact: true }).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await deleteButton.click();
    await page.getByText("Photo deleted.", { exact: true }).waitFor();
    await page.getByText("[DURING] Beta canal", { exact: true }).waitFor({ state: "hidden" });
    await page.getByText("[DURING] local-b", { exact: true }).waitFor();
    assert.equal(deleteAttempts, 2);
  } else {
    assert.equal(await deleteButton.count(), 0);
  }
  if (["DOMAIN_MASTER", "PESO_ADMIN", "PESO_STAFF", "DOLE_COORDINATOR"].includes(testRole)) {
    photos.push(photo("second-photo", "a", "Aplaya", 1, "[BEFORE] Second photo"));
    await program.selectOption("a");
    await phase.selectOption("BEFORE");
    await page.getByText("[BEFORE] Second photo", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Select All (2)", exact: true }).click();
    await page.getByRole("button", { name: "Move to Work Program" }).click();
    const dialog = page.getByRole("dialog", { name: "Move 2 selected photos" });
    assert.ok(await dialog.getByRole("button", { name: "Move photos" }).isDisabled());
    await dialog.getByLabel("Destination work program").selectOption("b");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(moveAttempts, 0);
    await page.getByRole("button", { name: "Move to Work Program" }).click();
    await dialog.getByLabel("Destination work program").selectOption("b");
    await dialog.getByRole("button", { name: "Move photos" }).click();
    await dialog.getByRole("alert").waitFor();
    await dialog.getByRole("button", { name: "Move photos" }).click();
    await page.getByText("Moved 2 photos to Batch B.", { exact: true }).waitFor();
    await page.getByText("[BEFORE] Second photo", { exact: true }).waitFor({ state: "hidden" });
    await program.selectOption("b");
    await page.getByText("[BEFORE] Alpha garden", { exact: true }).waitFor();
    await page.getByText("[BEFORE] Second photo", { exact: true }).waitFor();
    assert.equal(moveAttempts, 2);
    console.log("PASS: batch move selection, cancel, error retry, source refresh and destination visibility.");
  }
  assert.deepEqual(errors, []);
  console.log("PASS: All Programs combines online/offline photos per barangay; day, phase, activity, and individual-program filters work; uploads require a specific program.");
} finally { await context.close(); await browser.close(); }
