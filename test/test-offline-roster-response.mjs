import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);
const file = "src/app/api/v1/programs/[id]/beneficiaries/route.ts";
const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
let user = { role: "TUPAD_COORDINATOR", assignedBarangay: "Ibona" };
let rows = [{ id: "test-1", attendanceRecords: [] }];
let reads = 0;
const exports = {};
new Function("exports", "require", code)(exports, name => {
  if (name === "@/lib/auth") return { getCurrentUser: async () => user, isAdminUser: () => false };
  if (name === "@/lib/dingalan-groupings") return { normalizeBarangayName: value => value };
  if (name === "@/lib/prisma") return { default: { programBeneficiary: { findMany(query) {
    reads++;
    assert.equal(query.where.programId, "test");
    assert.equal(query.where.beneficiary.barangay.equals, "Ibona");
    assert.equal(query.where.participationStatus.not, "REPLACED");
    assert.deepEqual(Object.keys(query.select.beneficiary.select).sort(), ["barangay", "birthday", "fullName", "sitio"]);
    return rows;
  } } } };
  return name.startsWith("@/") ? {} : require(name);
});
const fetchRoster = headers => exports.GET(new Request("http://localhost/test?view=offline&barangay=Other", { headers }), { params: { id: "test" } });
const first = await fetchRoster();
assert.equal(first.status, 200);
assert.deepEqual((await first.json()).beneficiaries, rows);
assert.match(first.headers.get("cache-control"), /private, no-cache/);
assert.match(first.headers.get("vary"), /Cookie, Authorization/);
const headers = { "if-none-match": first.headers.get("etag") };
const unchanged = await fetchRoster(headers);
assert.equal(unchanged.status, 304);
assert.equal(await unchanged.text(), "");
rows = [{ id: "test-1", attendanceRecords: [{ morningTimeIn: "08:00" }] }];
const changed = await fetchRoster(headers);
assert.equal(changed.status, 200);
assert.notEqual(changed.headers.get("etag"), headers["if-none-match"]);
user = null;
assert.equal((await fetchRoster(headers)).status, 401);
assert.equal(reads, 3);
console.log("PASS: scoped compact roster, empty unchanged response, updated attendance and expired session.");
