import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readProof, saveImage } from "../src/server/images";
import { runCommand } from "../src/server/register";

test("one account has the same profile on every business", {
  skip: !process.env.POS_TEST_DATABASE_URL && "Set POS_TEST_DATABASE_URL to a migrated local test database.",
}, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const pin = "4321";
  const ana = { id: randomUUID(), email: `ana.${randomUUID().slice(0, 8)}@email.com` };
  const owner = { id: randomUUID() };
  const stranger = { id: randomUUID() };
  const own = await runCommand(ana, { action: "setup", name: "Ana's Bakes", currency: "PHP", timeZone: "Asia/Manila", pin });
  const mine = own.business!.id;
  const other = (await runCommand(owner, { action: "setup", name: "Kape Cart", currency: "PHP", timeZone: "Asia/Manila", pin })).business!.id;
  await runCommand(stranger, { action: "setup", name: "Elsewhere", currency: "PHP", timeZone: "Asia/Manila", pin });

  const photo = await saveImage({ ...ana, businessId: mine }, "image/png", Buffer.from("face"), false, true);
  const idPhoto = (await saveImage({ ...ana, businessId: mine }, "image/png", Buffer.from("id"), true, false, undefined, true)).split("/").at(-1)!;
  await runCommand({ ...ana, businessId: mine }, {
    action: "profile", name: "Ana Cruz", photo,
    details: { phone: "0917 123 4567", validId: "/api/proofs/" + idPhoto },
  });

  // Joining another team brings the profile along, over the owner's name for the invite.
  const invited = await runCommand(owner, { action: "invite", name: "Annie", email: "", rate: 0, pin });
  await runCommand(ana, { action: "acceptInvite", code: invited.team!.find((m) => !m.joined)!.inviteCode });
  const there = await runCommand({ ...ana, businessId: other }, { action: "bootstrap" });
  assert.equal(there.me!.name, "Ana Cruz");
  assert.equal(there.me!.photo, photo);
  assert.equal(there.me!.details!.phone, "0917 123 4567");

  // A change on either business shows on both.
  await runCommand({ ...ana, businessId: other }, { action: "profile", name: "Ana C.", photo: null });
  const home = await runCommand({ ...ana, businessId: mine }, { action: "bootstrap" });
  assert.equal(home.me!.name, "Ana C.");
  assert.equal(home.me!.photo, undefined);
  assert.equal(home.me!.details!.phone, "0917 123 4567");

  // The other owner sees the same details, read-only, and the ID photo saved on Ana's business.
  const asOwner = await runCommand(owner, { action: "bootstrap" });
  const anaRow = asOwner.team!.find((m) => m.name === "Ana C.")!;
  assert.equal(anaRow.details!.phone, "0917 123 4567");
  assert.ok(await readProof(owner, idPhoto));
  assert.equal(await readProof(stranger, idPhoto), null);
  await assert.rejects(runCommand(owner, { action: "profile", memberId: anaRow.id, name: "Renamed", pin }), /your own profile/);

  // Deleting her own business keeps her profile photo and ID for the other team.
  const kept = await saveImage({ ...ana, businessId: mine }, "image/png", Buffer.from("face 2"), false, true);
  await runCommand({ ...ana, businessId: mine }, { action: "profile", photo: kept });
  await runCommand({ ...ana, businessId: mine }, { action: "deleteBusiness", businessId: mine, pin });
  const after = await runCommand({ ...ana, businessId: other }, { action: "bootstrap" });
  assert.equal(after.me!.photo, kept);
  assert.ok(await readProof(owner, idPhoto));
});
