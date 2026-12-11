import type { OptionGroup, Product } from "./types";

/** A choice's identity across the menu: the same kind, name and options. */
export function choiceKey(g: Omit<OptionGroup, "id">) {
  return (
    (g.required ? "1" : "0") +
    g.name.trim().toLocaleLowerCase() +
    "|" +
    g.options.map((o) => o.name.trim().toLocaleLowerCase() + ":" + o.price).join(",")
  );
}

/** The choices on a set of items, each once, with how many of the items have it. */
export function choicesOn(items: Product[]) {
  const seen = new Map<string, { key: string; group: OptionGroup; count: number }>();
  for (const item of items)
    for (const group of new Map((item.groups ?? []).map((g) => [choiceKey(g), g])).values()) {
      const key = choiceKey(group);
      const entry = seen.get(key) ?? { key, group, count: 0 };
      entry.count++;
      seen.set(key, entry);
    }
  return [...seen.values()];
}

/** A choice typed in the bulk editor. With replaces, it takes the place of that choice where an item has it. */
export interface ChoiceEdit {
  group: OptionGroup;
  replaces?: string;
}

const sameChoice = (a: OptionGroup, b: OptionGroup) =>
  a.required === b.required && a.name.trim().toLocaleLowerCase() === b.name.trim().toLocaleLowerCase();

/** IDs are prefixed with the item's, so each item's copy of a choice is its own. */
function copyFor(itemId: string, group: OptionGroup): OptionGroup {
  return {
    ...group,
    id: `${itemId}:${group.id}`,
    options: group.options.map((o) => ({ ...o, id: `${itemId}:${o.id}` })),
  };
}

/**
 * One item's choices after a bulk edit. Choices in `off` come off, an edited choice replaces
 * its original in place, and a new choice goes on every item, replacing one of the same
 * kind and name the item already has.
 */
export function bulkChoices(item: Product, off: ReadonlySet<string>, edits: ChoiceEdit[]): OptionGroup[] {
  const out: OptionGroup[] = [];
  for (const group of item.groups ?? []) {
    const key = choiceKey(group);
    if (off.has(key)) continue;
    const edit = edits.find((e) => e.replaces === key);
    out.push(edit ? copyFor(item.id, edit.group) : group);
  }
  for (const { group, replaces } of edits) {
    if (replaces) continue;
    const at = out.findIndex((g) => sameChoice(g, group));
    if (at >= 0) out[at] = copyFor(item.id, group);
    else out.push(copyFor(item.id, group));
  }
  if (out.length > 32) throw Error(`${item.name} would have more than 32 choices.`);
  return out;
}
