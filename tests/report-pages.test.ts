import test from "node:test";
import assert from "node:assert/strict";
import { demoBootstrap } from "../src/lib/demo";
import { makeSale } from "../src/lib/domain";
import { receiptExportPages, wrapReceiptText } from "../src/lib/report-export";
import { downloadImagePages, imageFilename, type ImagePages } from "../src/lib/image-pages";
import type { Sale } from "../src/lib/types";

function fixture(): Sale {
  const demo = demoBootstrap("report-test");
  const item = demo.menu.find((p) => p.name === "Butter Croissant")!;
  return { ...makeSale({
    id: "proof-sale", shift: demo.shift!, sequence: 1, cart: [{ productId: item.id, quantity: 1, optionIds: [] }],
    tender: "cash", received: item.price, soldOut: [], createdAt: "2026-12-01T02:00:00Z",
  }), proofs: ["photo-a", "photo-b", "photo-c"] };
}
const fmt = (n: number) => `₱${n / 100}`;
const measure = (text: string) => [...text].length * 8;

test("each photo has a page, retains its receipt, and excludes other shifts and receipts without evidence", () => {
  const sale = fixture();
  const other = { ...sale, id: "other", shiftId: "other-shift" };
  const cash = { ...sale, id: "no-proofs", proofs: [] };
  const { pages, photos, receipts } = receiptExportPages([sale, other, cash], sale.shiftId, fmt, measure);
  assert.equal(photos, 3);
  assert.equal(receipts, 1);
  assert.deepEqual(pages.map((p) => p.photo), [0, 1, 2]);
  assert.ok(pages.every((p) => p.sale === sale && p.parts === 3));
  assert.deepEqual(pages.map((p) => p.part), [1, 2, 3]);
  assert.ok(pages[0].rows.length > 0);
});

test("long receipts and options continue without dropping details or evidence", () => {
  const sale = fixture();
  sale.lines = Array.from({ length: 80 }, (_, i) => ({ ...sale.lines[0], name: `Menu item ${i + 1}`, options: ["Very long option ".repeat(12)] }));
  const { pages } = receiptExportPages([sale], sale.shiftId, fmt, measure);
  const detailPages = pages.filter((p) => p.photo === undefined);
  assert.ok(detailPages.length > 3);
  assert.ok(detailPages.every((p) => p.rows.length <= 26));
  const rows = pages.flatMap((p) => p.rows.map((r) => r.text)).join(" ");
  for (let i = 1; i <= 80; i++) assert.ok(rows.includes(`Menu item ${i}`));
  assert.deepEqual(pages.filter((p) => p.photo !== undefined).map((p) => p.photo), [0, 1, 2]);
  assert.ok(pages.every((p) => p.parts === pages.length));
});

test("moderate receipts keep all details beside the first photo instead of adding a page", () => {
  const sale = fixture();
  sale.proofs = ["photo-a"];
  sale.lines = Array.from({ length: 9 }, (_, i) => ({ ...sale.lines[0], name: `Menu item ${i + 1}`, options: [] }));
  const { pages } = receiptExportPages([sale], sale.shiftId, fmt, measure);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].photo, 0);
  assert.equal(pages[0].rows.length, 11);
  for (let i = 1; i <= 9; i++) assert.ok(pages[0].rows.some((row) => row.text === `Menu item ${i}`));
});

test("a long receipt uses space above its photo for the final details", () => {
  const sale = fixture();
  sale.proofs = ["photo-a", "photo-b"];
  sale.lines = Array.from({ length: 26 }, (_, i) => ({ ...sale.lines[0], name: `Menu item ${i + 1}`, options: [] }));
  const { pages } = receiptExportPages([sale], sale.shiftId, fmt, measure);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].rows.length, 25);
  assert.equal(pages[1].photo, 0);
  assert.equal(pages[1].rows.length, 3);
  const rows = pages.flatMap((page) => page.rows);
  for (let i = 1; i <= 26; i++) assert.equal(rows.filter((row) => row.text === `Menu item ${i}`).length, 1);
});

test("multiple evidence pages share receipt details before creating any detail-only pages", () => {
  const sale = fixture();
  sale.proofs = ["payment", "discount"];
  sale.lines = Array.from({ length: 20 }, (_, i) => ({ ...sale.lines[0], name: `Menu item ${i + 1}`, options: [] }));
  const { pages } = receiptExportPages([sale], sale.shiftId, fmt, measure);
  assert.deepEqual(pages.map((page) => page.photo), [0, 1]);
  assert.deepEqual(pages.map((page) => page.rows.length), [11, 11]);
  const rows = pages.flatMap((page) => page.rows);
  for (let i = 1; i <= 20; i++) assert.equal(rows.filter((row) => row.text === `Menu item ${i}`).length, 1);
});

test("10,000 sales retain every evidence photo without loading image data to plan pages", () => {
  const sale = fixture();
  const sales = Array.from({ length: 10000 }, (_, i) => ({ ...sale, id: `sale-${i}`, sequence: i + 1, proofs: i % 2 ? [] : sale.proofs }));
  const plan = receiptExportPages(sales, sale.shiftId, fmt, measure);
  assert.equal(plan.receipts, 5000);
  assert.equal(plan.photos, 15000);
  assert.equal(plan.pages.length, 15000);
  assert.equal(plan.pages.at(-1)!.sale.sequence, 9999);
  assert.equal(plan.pages.at(-1)!.photo, 2);
});

test("long unbroken text wraps within page width", () => {
  const value = "🍵".repeat(150);
  const lines = wrapReceiptText(value, measure, 160);
  assert.equal(lines.join(""), value);
  assert.ok(lines.every((line) => measure(line) <= 160));
});

test("saving streams every PNG in order without a batch limit", async () => {
  const rendered: number[] = [];
  const downloads: string[] = [];
  const pages: ImagePages = { count: 31, label: String, render: async (i) => { rendered.push(i); return new Blob([`page-${i}`], { type: "image/png" }); } };
  let completed = 0;
  await downloadImagePages(pages, "Report", 0, new AbortController().signal, (count) => { completed = count; }, async (blob, name) => {
    assert.equal(await blob.text(), `page-${downloads.length}`);
    downloads.push(name);
  });
  assert.deepEqual(rendered, Array.from({ length: 31 }, (_, i) => i));
  assert.equal(completed, 31);
  assert.equal(new Set(downloads).size, 31);
  assert.equal(downloads.at(-1), "Report-page-0031.png");
});

test("a failed photo resumes at that page without downloading earlier pages again", async () => {
  const downloads: string[] = [];
  let completed = 0;
  let broken = true;
  const pages: ImagePages = { count: 5, label: String, render: async (i) => {
    if (i === 2 && broken) throw Error("Photo unavailable");
    return new Blob(["png"], { type: "image/png" });
  } };
  const download = async (_blob: Blob, name: string) => { downloads.push(name); };
  await assert.rejects(downloadImagePages(pages, "Report", 0, new AbortController().signal, (count) => { completed = count; }, download), /Photo unavailable/);
  assert.equal(completed, 2);
  broken = false;
  await downloadImagePages(pages, "Report", completed, new AbortController().signal, (count) => { completed = count; }, download);
  assert.deepEqual(downloads, Array.from({ length: 5 }, (_, i) => imageFilename("Report", i, 5)));
});

test("Stop cancels before the next photo and preserves progress", async () => {
  const control = new AbortController();
  const pages: ImagePages = { count: 10, label: String, render: async () => new Blob(["png"]) };
  let completed = 0;
  await assert.rejects(downloadImagePages(pages, "Report", 0, control.signal, (count) => {
    completed = count;
    if (count === 2) control.abort();
  }, async () => {}), { name: "AbortError" });
  assert.equal(completed, 2);
  assert.equal(imageFilename("Market / Shift", 100000, 100001), "Market - Shift-page-100001.png");
});

test("phones save through the share sheet and computers download", async () => {
  const { savesThroughShareSheet } = await import("../src/lib/image-pages");
  const canShare = (data?: ShareData) => Boolean(data?.files?.length);
  const iphone = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)", platform: "iPhone", maxTouchPoints: 5, canShare };
  const ipad = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 5, canShare };
  const android = { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)", platform: "Linux armv8l", maxTouchPoints: 5, canShare };
  const mac = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", platform: "MacIntel", maxTouchPoints: 0, canShare };
  assert.equal(savesThroughShareSheet(iphone), true);
  assert.equal(savesThroughShareSheet(ipad), true);
  assert.equal(savesThroughShareSheet(android), true);
  assert.equal(savesThroughShareSheet(mac), false);
  assert.equal(savesThroughShareSheet({ ...iphone, canShare: undefined }), false);
  assert.equal(savesThroughShareSheet({ ...iphone, canShare: () => false }), false);
});

test("photo file names stay plain so phones keep the .png", () => {
  assert.equal(imageFilename("Legazpi Sunday Market • Day 1", 0, 3), "Legazpi Sunday Market - Day 1-page-0001.png");
  assert.equal(imageFilename("Shift 1 · Dec 2", 1, 3), "Shift 1 - Dec 2-page-0002.png");
  assert.equal(imageFilename("Café Niño", 0, 1), "Cafe Nino-page-0001.png");
  assert.equal(imageFilename("•••", 0, 1), "Report-page-0001.png");
});
