"use client";

import { useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { itemInitials } from "@/lib/item-photos";
import type { ReceiptLine } from "@/lib/types";
import { buzz } from "./ui";

export function ItemPreview({ name, image, size, tile = false }: {
  name: string;
  image?: string;
  size?: 24 | 36 | 40 | 48;
  tile?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  return (
    <span
      className={`item-preview${tile ? " item-preview-tile" : ""}`}
      style={size ? { width: size, fontSize: size * 0.35 } : undefined}
      aria-hidden="true"
    >
      {image && failed !== image ? (
        <img src={image} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(image)} />
      ) : itemInitials(name)}
    </span>
  );
}

export function ReceiptItemPreviews({ lines, photos, fallbackPhotos, max = 2, announce = false }: {
  lines: Pick<ReceiptLine, "productId" | "name">[];
  photos?: ReadonlyMap<string, string>;
  fallbackPhotos?: ReadonlyMap<string, string>;
  max?: number;
  announce?: boolean;
}) {
  const items = new Map<string, string>();
  for (const line of lines) {
    if (!items.has(line.productId)) items.set(line.productId, line.name);
  }
  if (!items.size) return null;
  const rest = items.size - max;
  return (
    <span
      className="item-preview-stack"
      role={announce ? "img" : undefined}
      aria-label={announce ? [...items.values()].join(", ") : undefined}
      aria-hidden={announce ? undefined : true}
    >
      {[...items].slice(0, max).map(([id, name]) => (
        <span key={id} className="item-preview-layer">
          <ItemPreview name={name} image={photos?.get(id) ?? fallbackPhotos?.get(id)} />
        </span>
      ))}
      {rest > 0 && (
        <span className="item-preview-layer" aria-hidden="true">
          <span className="item-preview item-preview-more">+{rest}</span>
        </span>
      )}
    </span>
  );
}

/**
 * A list row whose photo and body are two sibling buttons: the photo opens the item's own sheet,
 * the rest of the row opens what the row is about (its stock actions, its sales). Without
 * `onPhoto` it is one plain row button, photo included.
 */
export function PhotoRow({ name, image, onPhoto, lead, className = "", children, ...button }: ButtonHTMLAttributes<HTMLButtonElement> & {
  name: string;
  image?: string;
  onPhoto?: () => void;
  /** Shown before the photo, such as a rank; a tap on it counts as a tap on the row. */
  lead?: ReactNode;
  children: ReactNode;
}) {
  const main = useRef<HTMLButtonElement>(null);
  if (!onPhoto) {
    return (
      <button type="button" className={`list-row ${className}`} {...button}>
        {lead}
        <ItemPreview name={name} image={image} />
        {children}
      </button>
    );
  }
  return (
    <div className="photo-row">
      {lead && <span className="photo-row-lead" aria-hidden="true" onClick={() => main.current?.click()}>{lead}</span>}
      <button type="button" className="photo-row-photo" aria-label={`Open ${name}`} aria-haspopup="dialog"
        onClick={() => { buzz.tap(); onPhoto(); }}>
        <ItemPreview name={name} image={image} />
      </button>
      <button ref={main} type="button" className={`list-row ${className}`} {...button}>
        {children}
      </button>
    </div>
  );
}
