import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { prepareCommandPhotos, digest } from "../src/lib/offline-command";
import { privateCommandPhotos } from "../src/lib/booth-photos";
import { runCommand } from "../src/server/register";
import { saveImage, readImage, readProof, imageByteLimit } from "../src/server/images";
import { loadRegister, mergeServer, queueCommand } from "../src/lib/register-store";
import { reopenShift } from "../src/lib/reopen-shift";
import { shiftNow } from "./schedule";

const photo = "data:image/png;base64,aGVsbG8=";

test("offline booth photo URLs are private, stable, and distinct from public image IDs", async () => {
  const opening = { action: "open", openingPhotos: [photo] };
  const first = await prepareCommandPhotos(opening, "business:device");
  const again = await prepareCommandPhotos(opening, "business:device");
  const closing = await prepareCommandPhotos({ action: "close", closingPhotos: [photo] }, "business:device");
  const publicPhoto = await prepareCommandPhotos({ action: "profile", photo }, "business:device");
  assert.deepEqual(first, again);
  assert.match(first.value.openingPhotos[0], /^\/api\/proofs\//);
  assert.equal(first.value.openingPhotos[0], closing.value.closingPhotos[0]);
  assert.notEqual(Object.keys(first.photos)[0], Object.keys(publicPhoto.photos)[0]);
  assert.ok(privateCommandPhotos("open") && privateCommandPhotos("close"));
  assert.equal(privateCommandPhotos("profile"), false);
});

test("opening and closing booth evidence survives offline replay, reload and retries", { skip: !process.env.POS_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = crypto.randomUUID(), outsider = crypto.randomUUID(), pin = "6734";
  const call = (input: object) => runCommand(owner, { pin, ...input });
  const bootstrap = await call({ action: "setup", name: "Booth photos", currency: "USD", timeZone: "UTC" });
  await call({ action: "menu", menu: [{ id: "coffee", name: "Coffee", category: "Drinks", price: 200, groups: [] }] });
  const bookingId = await shiftNow(call, pin);
  await mergeServer(owner, await call({ action: "bootstrap" }));
  const opening = await queueCommand(owner, { action: "open", openingCash: 0, stock: {}, checked: [], bookingId, openingPhotos: [photo] });
  assert.deepEqual(opening.state.shift!.openingPhotos, [photo]);
  const first = opening.state.pending[0];
  assert.equal(first.type, "command");
  if (first.type !== "command") throw Error("Expected opening command");
  const before = await digest(first.request);
  const actor = { id: owner, businessId: bootstrap.business!.id };
  const hd = Buffer.alloc(1_200_000, 1);
  assert.equal(imageByteLimit(true), 2_000_000);
  assert.equal(imageByteLimit(false), 400_000);
  const hdAddress = await saveImage(actor, "image/jpeg", hd, true);
  assert.deepEqual((await readProof(actor, hdAddress.split("/").at(-1)!))!.data, hd);
  await assert.rejects(saveImage(actor, "image/jpeg", hd, false), { status: 413 });
  await assert.rejects(saveImage(actor, "image/jpeg", Buffer.alloc(2_000_001), true), { status: 413 });
  for (const [id, source] of Object.entries(first.photos!)) {
    const bytes = Buffer.from(source.split(",")[1], "base64");
    const address = await saveImage(actor, "image/png", bytes, true, false, id);
    assert.equal(await saveImage(actor, "image/png", bytes, true, false, id), address);
    assert.equal(await readImage(id), null);
    assert.deepEqual((await readProof(actor, id))!.data, bytes);
    assert.equal(await readProof({ id: outsider }, id), null);
  }
  assert.equal(await digest(first.request), before);
  const opened = await call({ action: "offlineCommand", request: first.request });
  assert.deepEqual(opened.shift!.openingPhotos, first.request.command.openingPhotos);
  const rentId = crypto.randomUUID();
  const withRent = await call({ action: "sync", deviceId: opening.state.deviceId, till: opened.shift!.id, events: [{
    type: "expense", id: rentId, shiftId: opened.shift!.id,
    expense: { id: rentId, shiftId: opened.shift!.id, createdAt: new Date().toISOString(), label: "Rent", amount: 1, source: "pocket" },
  }] });
  await mergeServer(owner, withRent, [first.id]);
  const closing = await queueCommand(owner, { action: "close", countedCash: 0, pin, closingPhotos: [photo, photo] });
  const last = closing.state.pending[0];
  if (last.type !== "command") throw Error("Expected closing command");
  for (const [id, source] of Object.entries(last.photos!)) await saveImage(actor, "image/png", Buffer.from(source.split(",")[1], "base64"), true, false, id);
  const request = { action: "offlineCommand", request: last.request, approval: last.approval };
  const closed = await call(request);
  assert.deepEqual((await call(request)).shifts, closed.shifts);
  await mergeServer(owner, closed, [last.id]);
  const saved = (await loadRegister(owner)).shifts.find((shift) => shift.id === opened.shift!.id)!;
  assert.deepEqual(saved.openingPhotos, first.request.command.openingPhotos);
  assert.deepEqual(saved.closingPhotos, last.request.command.closingPhotos);
  const reopened = reopenShift(saved);
  assert.deepEqual(reopened.openingPhotos, saved.openingPhotos);
  assert.equal(reopened.closingPhotos, undefined);
});

test("booth photos cannot reference public images or another business's private images", { skip: !process.env.POS_TEST_DATABASE_URL }, async () => {
  process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
  const owner = crypto.randomUUID(), other = crypto.randomUUID(), pin = "6734", deviceId = crypto.randomUUID();
  const call = (input: object) => runCommand(owner, { deviceId, pin, ...input });
  await call({ action: "setup", name: "Photo scope", currency: "USD", timeZone: "UTC" });
  await call({ action: "menu", menu: [{ id: "coffee", name: "Coffee", category: "Drinks", price: 200, groups: [] }] });
  const bookingId = await shiftNow(call, pin);
  const otherBusiness = await runCommand(other, { action: "setup", name: "Other photo scope", currency: "USD", timeZone: "UTC", pin });
  const foreign = await saveImage({ id: other, businessId: otherBusiness.business!.id }, "image/png", Buffer.from("sample"), true);
  const open = { action: "open", bookingId, openingCash: 0, stock: {}, checked: [] };
  await assert.rejects(call({ ...open, openingPhotos: ["/api/proofs/" + "-".repeat(36)] }), { status: 400 });
  await assert.rejects(call({ ...open, openingPhotos: [foreign] }), { status: 400 });
  await assert.rejects(call({ ...open, openingPhotos: [foreign.replace("/proofs/", "/images/")] }), { status: 400 });
  const shift = (await call(open)).shift!;
  const rentId = crypto.randomUUID();
  await call({ action: "sync", till: shift.id, events: [{ type: "expense", id: rentId, shiftId: shift.id,
    expense: { id: rentId, shiftId: shift.id, createdAt: new Date().toISOString(), label: "Rent", amount: 1, source: "pocket" } }] });
  await assert.rejects(call({ action: "close", shiftId: shift.id, countedCash: 0, closingPhotos: [foreign] }), { status: 400 });
  assert.equal((await call({ action: "bootstrap" })).shift!.closedAt, null);
});
