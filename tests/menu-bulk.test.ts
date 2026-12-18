import assert from "node:assert/strict";
import test from "node:test";
import { bulkChoices, choiceKey, choicesOn } from "../src/lib/menu-bulk";
import type { OptionGroup, Product } from "../src/lib/types";

const size: OptionGroup = { id: "s", name: "Size", required: true, options: [{ id: "r", name: "Regular", price: 0 }, { id: "l", name: "Large", price: 2000 }] };
const extras: OptionGroup = { id: "e", name: "Extras", required: false, options: [{ id: "x", name: "Extra shot", price: 3000 }] };
const latte: Product = { id: "latte", name: "Latte", category: "", price: 12000, groups: [size, extras] };
const tea: Product = { id: "tea", name: "Tea", category: "", price: 9000, groups: [] };

test("choicesOn lists each choice once with how many items have it", () => {
  const list = choicesOn([latte, tea, { ...tea, id: "tea2", groups: [size] }]);
  assert.deepEqual(list.map((c) => [c.group.name, c.count]), [["Size", 2], ["Extras", 1]]);
});

test("a choice taken off leaves the others in place", () => {
  assert.deepEqual(bulkChoices(latte, new Set([choiceKey(size)]), []), [extras]);
});

test("a changed choice replaces its original in place, only where it was", () => {
  const bigger: OptionGroup = { ...size, id: "d", options: [...size.options, { id: "xl", name: "XL", price: 4000 }] };
  const edits = [{ group: bigger, replaces: choiceKey(size) }];
  const out = bulkChoices(latte, new Set(), edits);
  assert.deepEqual(out.map((g) => g.name), ["Size", "Extras"]);
  assert.equal(out[0].options.length, 3);
  assert.equal(out[0].id, "latte:d");
  assert.deepEqual(bulkChoices(tea, new Set(), edits), []);
});

test("a new choice goes on every item and replaces one with the same name", () => {
  const sweet: OptionGroup = { id: "n", name: "size", required: true, options: [{ id: "m", name: "Medium", price: 0 }] };
  assert.deepEqual(bulkChoices(latte, new Set(), [{ group: sweet }]).map((g) => g.options[0].name), ["Medium", "Extra shot"]);
  assert.deepEqual(bulkChoices(tea, new Set(), [{ group: sweet }]).map((g) => g.id), ["tea:n"]);
});
