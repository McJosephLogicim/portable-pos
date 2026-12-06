"use client";

import { saveMenuItem, stockLeft, stockReplay } from "@/lib/domain";
import { isSimpleMode } from "@/lib/settings";
import { stockListsOf } from "@/lib/stock-lists";
import type { Shift } from "@/lib/types";
import { ItemSheet } from "./menu-settings";
import { useCommit, type EditorProps } from "./settings";
import { StockSheet } from "./stock-settings";

/**
 * The sheet a Stock left row stands for, as Recipes opens it: a stock, prep or equipment
 * item's StockSheet, or a counted menu item's ItemSheet. Returns null for an item that
 * exists only on this till, which has no sheet of its own.
 */
export function tillItemKind(editor: EditorProps, stockId: string) {
  const product = editor.state.menu.find((p) => p.id === stockId && p.stock && !p.uses?.length);
  if (product) return { product } as const;
  const item = editor.state.business?.settings.stockItems?.find((i) => i.id === stockId);
  return item ? { item } as const : null;
}

export function TillItemSheet({ editor, shift, stockId, onClose }: {
  editor: EditorProps;
  /** The open till on this phone, so "Left this shift" can change it. Null opens the item without it. */
  shift: Shift | null;
  stockId: string;
  onClose: () => void;
}) {
  const commit = useCommit(editor);
  const business = editor.state.business!;
  const settings = business.settings;
  const kind = tillItemKind(editor, stockId);
  if (!kind) return null;
  if ("product" in kind) {
    const product = kind.product;
    return (
      <ItemSheet
        simple={isSimpleMode(settings)}
        product={product}
        currency={business.currency}
        menu={editor.state.menu}
        menuCategories={settings.menuCategories}
        liveShift={Boolean(shift)}
        counted={shift ? Object.keys(stockLeft(shift, [])) : []}
        stockItems={settings.stockItems}
        pricing={settings.pricing}
        canCreateStock
        onClose={onClose}
        onSave={(item, counts, created = []) =>
          commit.run(async (pin) => {
            if (created.length)
              await editor.onSave(commit.input({ stockItems: [...(settings.stockItems ?? []), ...created] }), pin);
            await editor.onMenu(saveMenuItem(editor.state.menu, item), pin, counts);
          }, "Saved " + item.name)
        }
      />
    );
  }
  const list = settings.stockItems ?? [];
  return (
    <StockSheet
      item={kind.item}
      live={shift ? stockReplay(shift, editor.state.sales) : undefined}
      stockItems={list}
      stockLists={stockListsOf(settings)}
      currency={business.currency}
      prepOnly={Boolean(kind.item.prep)}
      menu={editor.state.menu}
      onClose={onClose}
      onSave={(item, now) =>
        commit.settings(
          {
            stockItems: list.map((i) => (i.id === item.id ? item : i)),
            stockLists: stockListsOf({ ...settings, stockItems: list.map((i) => (i.id === item.id ? item : i)) }),
          },
          "Saved " + item.name,
          now,
        )
      }
    />
  );
}
