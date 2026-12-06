import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { documentCommandPhotos, privateCommandPhotos } from "../src/lib/booth-photos";
import { prepareCommandPhotos } from "../src/lib/offline-command";
import { cleanDetails, fieldProblem, staffDetailsDone, stepProblem, stepsDone } from "../src/lib/staff-details";
import { parseCommand } from "../src/server/input";
import { readProof, saveImage } from "../src/server/images";
import { runCommand } from "../src/server/register";

const full = {
  birthday: "2001-04-09",
  email: "bea@email.com",
  phone: "0917 123 4567",
  address: { name: "Mabini Street", address: "Quezon City, Metro Manila", lat: 14.676, lon: 121.0437 },
  emergencyName: "Maria Santos",
  emergencyRelationship: "Parent",
  emergencyPhone: "+63 917 765 4321",
  validId: "/api/proofs/" + randomUUID(),
};

test("staff details are done step by step, and the health ID is optional", () => {
  assert.equal(stepsDone(undefined), 0);
  assert.equal(stepsDone({ ...full, validId: undefined }), 2);
  assert.ok(staffDetailsDone(full));
  assert.match(stepProblem("personal", { ...full, email: "bea@" }), /email/);
  assert.match(stepProblem("emergency", { ...full, emergencyPhone: "12" }), /contact number/);
  assert.match(stepProblem("requirements", {}), /valid ID/);
  assert.equal(fieldProblem("birthday", "2999-01-01", "2026-12-05"), "Enter a real birthday.");
  assert.deepEqual(cleanDetails({ address: undefined, phone: " 0917 " }), { phone: "0917" });
});

test("ID photos in staff details upload as private documents", async () => {
  const photo = "data:image/png;base64,aGVsbG8=";
  const command = { action: "profile", details: { validId: photo } };
  const { value } = await prepareCommandPhotos(command, "business:device");
  assert.match(value.details.validId, /^\/api\/proofs\//);
  assert.ok(privateCommandPhotos("profile", command) && documentCommandPhotos("profile", command));
  assert.equal(documentCommandPhotos("open", { details: {} }), false);
  assert.throws(() => parseCommand({ action: "profile", details: { ...full, validId: "/api/images/" + randomUUID() } }));
  assert.throws(() => parseCommand({ action: "profile", details: { ...full, extra: "x" } }));
});

test("only the person and the owners see staff details and ID photos", {
  skip: !process.env.POS_TEST_DATABASE_URL && "Set POS_TEST_DATABASE_URL to a migrated local test database.",
}, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = { id: randomUUID() };
  const bea = { id: randomUUID() };
  const kim = { id: randomUUID() };
  const pin = "4321";
  const setup = await runCommand(owner, { action: "setup", name: "Mini's Pastries", currency: "PHP", timeZone: "Asia/Manila", pin });
  const businessId = setup.business!.id;
  for (const [person, name] of [[bea, "Bea"], [kim, "Kim"]] as const) {
    const invited = await runCommand(owner, { action: "invite", name, email: "", rate: 0, pin });
    await runCommand(person, { action: "acceptInvite", code: invited.team!.find((m) => !m.joined)!.inviteCode });
  }
  const id = (await saveImage({ ...bea, businessId }, "image/png", Buffer.from("id card"), true, false, undefined, true)).split("/").at(-1)!;
  // Until the details are saved, the photo is already only Bea's (and the owners').
  assert.equal(await readProof({ ...kim, businessId }, id), null);
  const saved = await runCommand({ ...bea, businessId }, { action: "profile", details: { ...full, validId: "/api/proofs/" + id } });
  assert.equal(saved.me!.details!.validId, "/api/proofs/" + id);
  assert.ok(await readProof({ ...bea, businessId }, id));
  assert.ok(await readProof({ ...owner, businessId }, id));
  assert.equal(await readProof({ ...kim, businessId }, id), null);

  const asKim = await runCommand({ ...kim, businessId }, { action: "bootstrap" });
  assert.equal(asKim.me!.details, undefined);
  assert.ok(asKim.teamRoster!.every((m) => !("details" in m)));
  await assert.rejects(
    runCommand({ ...kim, businessId }, { action: "profile", memberId: saved.me!.memberId, details: full }),
    /your own profile/,
  );

  const asOwner = await runCommand(owner, { action: "bootstrap" });
  const beaRow = asOwner.team!.find((m) => m.name === "Bea")!;
  assert.equal(beaRow.details!.phone, full.phone);
  // Owners can read them, but only the person edits their own.
  await assert.rejects(
    runCommand(owner, { action: "profile", memberId: beaRow.id, details: { ...full, phone: "0918 000 0000" }, pin }),
    /your own profile/,
  );
  // The same goes for their name and photo, and for owners renaming a joined teammate.
  await assert.rejects(runCommand(owner, { action: "profile", memberId: beaRow.id, name: "Bea Renamed", pin }), /your own profile/);
  await assert.rejects(runCommand(owner, { action: "profile", memberId: beaRow.id, photo: null, pin }), /your own profile/);
  await assert.rejects(runCommand(owner, { action: "member", memberId: beaRow.id, name: "Bea Renamed", rate: 0, pin }), /their own name/);
});
