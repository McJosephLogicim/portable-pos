"use client";

import { saveMenuItem, stockLeft, stockReplay } from "@/lib/domain";
import { isSimpleMode } from "@/lib/settings";
import { stockListsOf } from "@/lib/stock-lists";
import { ItemSheet } from "./menu-settings";
import { useCommit, type EditorProps } from "./settings";
import { StockSheet } from "./stock-settings";

/**
 * The sheet an item's photo opens, as Recipes opens it: a stock, prep or equipment item's
 * StockSheet, or a menu item's ItemSheet. A stock row (`sold` false) is a menu item only when
 * the item counts itself; an Items sold row is always one. Returns null for an item that exists
 * only on a till, which has no sheet of its own.
 */
export function tillItemKind(editor: EditorProps, stockId: string, sold = false) {
  const product = editor.state.menu.find((p) => p.id === stockId && (sold || (p.stock && !p.uses?.length)));
  if (product) return { product } as const;
  if (sold) return null;
  const item = editor.state.business?.settings.stockItems?.find((i) => i.id === stockId);
  return item ? { item } as const : null;
}

export function TillItemSheet({ editor, stockId, sold = false, onClose }: {
  editor: EditorProps;
  stockId: string;
  /** Opened from an Items sold row: always the menu item. */
  sold?: boolean;
  onClose: () => void;
}) {
  const commit = useCommit(editor);
  const business = editor.state.business!;
  const settings = business.settings;
  // Like Recipes, the live figures are the open till on this phone, whichever shift the row is from.
  const shift = editor.state.shift && !editor.state.shift.closedAt ? editor.state.shift : undefined;
  const kind = tillItemKind(editor, stockId, sold);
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
      live={shift && stockReplay(shift, editor.state.sales)}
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
