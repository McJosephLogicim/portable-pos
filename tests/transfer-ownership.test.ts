import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runCommand } from "../src/server/register";

test(
  "only the owner hands the business to a co-owner, and the team always keeps one owner",
  { skip: !process.env.POS_TEST_DATABASE_URL && "Set POS_TEST_DATABASE_URL to a migrated local test database." },
  async () => {
    process.env.DATABASE_URL = process.env.POS_TEST_DATABASE_URL;
    const ownerId = randomUUID();
    const partnerId = randomUUID();
    const helperId = randomUUID();
    const pin = "5150";
    const owner = (input: object) => runCommand(ownerId, { pin, ...input });
    const partner = (input: object) => runCommand(partnerId, { pin, ...input });
    const helper = (input: object) => runCommand(helperId, { pin, ...input });
    await owner({ action: "setup", name: "Hand-off stall", currency: "PHP", timeZone: "Asia/Manila" });
    for (const [name, join] of [["Bea", partner], ["Cy", helper]] as const) {
      const invited = await owner({ action: "invite", name, email: "", rate: 0 });
      await join({ action: "acceptInvite", code: invited.team!.find((m) => m.name === name)!.inviteCode });
    }
    const team = (await owner({ action: "bootstrap" })).team!;
    const bea = team.find((m) => m.name === "Bea")!;
    const cy = team.find((m) => m.name === "Cy")!;
    const me = team.find((m) => m.primaryOwner)!;

    // Only a co-owner can receive it.
    await assert.rejects(owner({ action: "transferOwnership", memberId: bea.id }), { status: 409, message: "Make them a co-owner first." });
    await owner({ action: "member", memberId: bea.id, rate: 0, owner: true });
    // A co-owner and a team member can't start it, and a wrong PIN stops the owner.
    await assert.rejects(partner({ action: "transferOwnership", memberId: bea.id }), { status: 403 });
    await assert.rejects(helper({ action: "transferOwnership", memberId: cy.id }), { status: 400 });
    await assert.rejects(owner({ action: "transferOwnership", memberId: bea.id, pin: "0000" }), { status: 403 });
    await assert.rejects(owner({ action: "transferOwnership", memberId: me.id }), { status: 409 });

    const after = await owner({ action: "transferOwnership", memberId: bea.id });
    const owners = after.team!.filter((m) => m.primaryOwner);
    assert.deepEqual(owners.map((m) => m.id), [bea.id]);
    assert.equal(after.team!.find((m) => m.id === me.id)!.owner, true);
    assert.equal(after.me!.owner, true);

    // The old owner is now a co-owner: they can't take it back, but the new owner can hand it back.
    await assert.rejects(owner({ action: "transferOwnership", memberId: bea.id }), { status: 403 });
    await assert.rejects(owner({ action: "member", memberId: bea.id, rate: 0, owner: false }), /original owner/);
    const back = await partner({ action: "transferOwnership", memberId: me.id });
    assert.deepEqual(back.team!.filter((m) => m.primaryOwner).map((m) => m.id), [me.id]);
  },
);
