"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, X } from "lucide-react";
import { MAX_BOOTH_PHOTOS } from "@/lib/booth-photos";
import { blobToDataUrl, compressEvidencePhoto } from "@/lib/photo";
import type { Shift } from "@/lib/types";
import { PhotoViewer } from "./receipt";
import { buzz, errorText, useProof } from "./ui";
import styles from "./booth-photos.module.css";

export function BoothPhotos({ value, onChange, onBusyChange, disabled, title = "Booth photos" }: {
  value: string[];
  onChange?: (photos: string[]) => void;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
  title?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<(string | null)[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const load = useProof();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let live = true;
    const blobs: string[] = [];
    void Promise.all(value.map(async (source) => {
      try {
        const url = await load(source);
        if (url.startsWith("blob:")) {
          if (!live) { URL.revokeObjectURL(url); return null; }
          blobs.push(url);
        }
        return url;
      } catch { return null; }
    })).then((photos) => { if (live) setShown(photos); });
    return () => { live = false; blobs.forEach((url) => URL.revokeObjectURL(url)); };
  }, [value, load]);
  const photos = shown.flatMap((src, i) => src ? [{ src, alt: `${title} ${i + 1}` }] : []);
  async function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || !onChange || busy || disabled) return;
    if (files.length + value.length > MAX_BOOTH_PHOTOS) { setError(`Add up to ${MAX_BOOTH_PHOTOS} booth photos.`); return; }
    setBusy(true); onBusyChange?.(true); setError("");
    try {
      const added: string[] = [];
      for (const file of files) added.push(await blobToDataUrl(await compressEvidencePhoto(file)));
      if (alive.current) { onChange([...value, ...added]); buzz.success(); }
    } catch (error) { if (alive.current) setError(errorText(error)); }
    finally { if (alive.current) { setBusy(false); onBusyChange?.(false); } }
  }
  return (
    <section className="stack gap-10" aria-label={title}>
      <div className="between section-head">
        <p className="group-title">{title}</p>
        {onChange && <span className="label">Optional</span>}
      </div>
      <div className={styles.photos}>
        {value.map((source, i) => <div key={source + i} className={styles.photo}>
          {shown[i] ? <button type="button" className={styles.thumbnail} aria-label={`View ${title.toLowerCase()} ${i + 1}`} aria-haspopup="dialog"
            onClick={() => setOpen(shown.slice(0, i).filter(Boolean).length)}><img src={shown[i]!} alt="" /></button> :
            <span className={styles.thumbnail}>{shown.length ? "Unavailable" : "Loading…"}</span>}
          {onChange && <button type="button" className={styles.remove} aria-label={`Remove booth photo ${i + 1}`} disabled={busy || disabled}
            onClick={() => onChange(value.filter((_, index) => index !== i))}><X size={14} aria-hidden="true" /></button>}
        </div>)}
        {onChange && value.length < MAX_BOOTH_PHOTOS && <button type="button" className={styles.add} aria-label="Take booth photo" disabled={busy || disabled}
          onClick={() => camera.current?.click()}><Camera size={21} strokeWidth={1.7} aria-hidden="true" /><span>{busy ? "Preparing…" : "Take photo"}</span></button>}
      </div>
      {onChange && value.length < MAX_BOOTH_PHOTOS && <button type="button" className={styles.choose} disabled={busy || disabled}
        onClick={() => input.current?.click()}>Choose photos</button>}
      {error && <p className="alert" role="alert">{error}</p>}
      {onChange && <>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Camera for booth photo" onChange={addPhotos} />
        <input ref={input} type="file" accept="image/*" multiple hidden aria-label="Choose booth photos" onChange={addPhotos} />
      </>}
      {open !== null && photos.length > 0 && <PhotoViewer photos={photos} initialIndex={Math.min(open, photos.length - 1)} title={title} onClose={() => setOpen(null)} />}
    </section>
  );
}

export function ShiftBoothPhotos({ shift }: { shift: Shift }) {
  return <>
    {shift.openingPhotos?.length ? <BoothPhotos title="Opening booth photos" value={shift.openingPhotos} /> : null}
    {shift.closingPhotos?.length ? <BoothPhotos title="Closing booth photos" value={shift.closingPhotos} /> : null}
  </>;
}
