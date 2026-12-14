import assert from "node:assert/strict";

export async function testPhotoMove({ db, load, admin, request }) {
  const programs = await Promise.all(["SOURCE", "DEST"].map(code => db.program.create({
    data: { programCode: "PHOTO-" + code, programName: code, workDays: { create: { dayNumber: 2, workDate: "2026-12-14" } } },
    include: { workDays: true },
  })));
  const [source, dest] = programs;
  const [oldItem, newItem] = await Promise.all(programs.map(async program => {
    const plan = await db.tupadWorkProgram.create({
      data: { programId: program.id, barangay: "Matawe", items: { create: { dayNumber: 2, area: "Canal", specificActivities: program.programCode } } },
      include: { items: true },
    });
    return plan.items[0];
  }));
  const photos = await Promise.all(["Matawe", "Matawe", "Ibona"].map((barangay, index) =>
    db.accomplishmentPhoto.create({ data: {
      programId: source.id, workDayId: source.workDays[0].id, workProgramItemId: oldItem.id, barangay,
      specificActivity: index === 0 ? "[BEFORE] Field work" : "[AFTER] Field work",
      fileName: "synthetic.jpg", fileKey: "synthetic", uploadedById: admin.id, status: "APPROVED",
    } }),
  ));
  const move = (ids, workProgramItemId) => load("src/app/api/v1/photos/move/route.ts").POST(request({ ids, programId: dest.id, workProgramItemId }));
  const ids = photos.slice(0, 2).map(p => p.id);
  const savedRole = admin.role, savedBarangay = admin.assignedBarangay;
  try {
    admin.role = "TUPAD_COORDINATOR";
    admin.assignedBarangay = "Matawe";
    assert.equal((await move([...ids, photos[2].id])).status, 403);
    assert.equal((await move([...ids, "missing"])).status, 409);
    assert.equal((await move(ids, oldItem.id)).status, 400);
    assert.equal(await db.accomplishmentPhoto.count({ where: { programId: source.id } }), 3);
    const result = await move([...ids, ids[0]]);
    assert.equal(result.status, 200, JSON.stringify(await result.clone().json()));
    assert.equal((await result.json()).count, 2);
    for (const before of photos.slice(0, 2)) {
      const moved = await db.accomplishmentPhoto.findUnique({ where: { id: before.id } });
      assert.deepEqual(moved, { ...before, programId: dest.id, workDayId: dest.workDays[0].id, workProgramItemId: null, workArea: oldItem.area });
    }
    assert.equal((await (await move(ids)).json()).count, 0);
    assert.equal((await (await move(ids, newItem.id)).json()).count, 2);
    for (const before of photos.slice(0, 2)) {
      const moved = await db.accomplishmentPhoto.findUnique({ where: { id: before.id } });
      assert.equal(moved.workProgramItemId, newItem.id);
      assert.equal(moved.specificActivity, before.specificActivity.replace("Field work", newItem.specificActivities));
    }
    assert.deepEqual(await db.accomplishmentPhoto.findUnique({ where: { id: photos[2].id } }), photos[2]);
    await db.program.update({ where: { id: dest.id }, data: { status: "CLOSED" } });
    assert.equal((await move(ids)).status, 404);
    console.log("PASS: scoped coordinator batch move, work day remapping, activity changes, phase preservation, atomic rejection, untouched unmarked photo and repeat submission.");
  } finally {
    admin.role = savedRole;
    admin.assignedBarangay = savedBarangay;
  }
}
