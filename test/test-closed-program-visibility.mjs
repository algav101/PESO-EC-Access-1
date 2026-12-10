// Verifies CLOSED work programs are hidden from TUPAD_COORDINATOR and TUPAD_ASSISTING_DOCUMENTOR
// while remaining visible to admins, PESO staff, and DOLE coordinators.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const syntheticPrograms = [
  { id: "p-active", programCode: "BATCH 3", programName: "Active Program", status: "ACTIVE" },
  { id: "p-closed-1", programCode: "Batch 3", programName: "Old Closed Program", status: "CLOSED" },
  { id: "p-closed-2", programCode: "TUPAD-DGL-2026-09", programName: "Archived Closed", status: "CLOSED" },
  { id: "p-draft", programCode: "BATCH 4", programName: "Draft Program", status: "DRAFT" },
];

let sessionUser = null;
const db = {
  program: {
    findMany: async ({ where } = {}) => {
      if (where?.status?.not === "CLOSED") {
        return syntheticPrograms.filter((p) => p.status !== "CLOSED");
      }
      return syntheticPrograms;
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
      if (name === "@/lib/prisma") return { __esModule: true, default: db };
      if (name === "@/lib/auth") return { getCurrentUser: async () => sessionUser, hasPermission: () => true };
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

const { GET } = load("src/app/api/v1/programs/route.ts");
const { filterVisibleProgramsForUser } = load("src/lib/permissions.ts");

for (const role of ["TUPAD_COORDINATOR", "TUPAD_ASSISTING_DOCUMENTOR"]) {
  sessionUser = { id: "u-1", role };
  const res = await GET(new Request("http://local.test/api/v1/programs"));
  assert.equal(res.status, 200);
  const { programs } = await res.json();
  assert.equal(programs.some((p) => p.status === "CLOSED"), false, `${role} must not see CLOSED programs in API`);
  assert.deepEqual(programs.map((p) => p.id), ["p-active", "p-draft"]);

  const clientFiltered = filterVisibleProgramsForUser(syntheticPrograms, sessionUser);
  assert.deepEqual(clientFiltered.map((p) => p.id), ["p-active", "p-draft"], `${role} client helper must hide CLOSED programs`);
}

for (const role of ["DOMAIN_MASTER", "PESO_ADMIN", "PESO_STAFF", "DOLE_COORDINATOR"]) {
  sessionUser = { id: "u-2", role };
  const res = await GET(new Request("http://local.test/api/v1/programs"));
  assert.equal(res.status, 200);
  const { programs } = await res.json();
  assert.equal(programs.length, 4, `${role} must still see all programs including CLOSED`);

  const clientFiltered = filterVisibleProgramsForUser(syntheticPrograms, sessionUser);
  assert.equal(clientFiltered.length, 4, `${role} client helper must preserve CLOSED programs`);
}

console.log("PASS: CLOSED programs are hidden from TUPAD_COORDINATOR and TUPAD_ASSISTING_DOCUMENTOR (API + offline cache) and preserved for admin/staff/DOLE.");
