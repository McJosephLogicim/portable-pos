"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronLeft, ChevronRight, Copy, Download, FileText, MoreHorizontal } from "lucide-react";
import { downloadImageFile, downloadImagePages, imageFilename, isAppleMobile, prepareImageFiles, savesThroughShareSheet, type ImagePages } from "@/lib/image-pages";
import { buzz, errorText, Sheet } from "./ui";
import styles from "./report-save.module.css";

type ReportPages = ImagePages & { receipts: number; photos: number };

export function ReportSaveSheet({ title, filename, text, textPreview, build, onClose, continueLabel }: {
  title: string;
  filename: string;
  text: string;
  textPreview?: ReactNode;
  build: () => Promise<ReportPages>;
  onClose: () => void;
  continueLabel?: string;
}) {
  const [pages, setPages] = useState<ReportPages>();
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<{ page: number; blob: Blob; url: string }>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [status, setStatus] = useState("");
  const [copied, setCopied] = useState(false);
  const [showText, setShowText] = useState(false);
  const [menuHost, setMenuHost] = useState<HTMLDialogElement>();
  const trigger = useRef<HTMLButtonElement>(null);
  const operation = useRef<AbortController | null>(null);
  const alive = useRef(false);
  const nextPage = useRef(0);
  const swipe = useRef<number | null>(null);
  const current = preview?.page === page ? preview : undefined;
  // Phones save to the photo library through the share sheet; computers download.
  const [share] = useState(() => savesThroughShareSheet());
  const files = useRef<{ pages?: ReportPages; list: File[] }>({ list: [] });
  const [ready, setReady] = useState(0);
  const [prepare, setPrepare] = useState(0);
  const photos = (count: number) => `${count} ${count === 1 ? "photo" : "photos"}`;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; operation.current?.abort(); };
  }, []);

  useEffect(() => {
    let live = true;
    setError("");
    void build().then((document) => { if (live) setPages(document); }).catch((error) => {
      if (live) { setError(errorText(error)); setShowText(true); }
    });
    return () => { live = false; };
  }, [build, retry]);

  useEffect(() => {
    if (!pages) return;
    const control = new AbortController();
    let url = "";
    setPreview(undefined);
    setError("");
    void pages.render(page, control.signal).then((blob) => {
      if (control.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPreview({ page, blob, url });
    }).catch((error) => { if (!control.signal.aborted) setError(errorText(error)); });
    return () => { control.abort(); if (url) URL.revokeObjectURL(url); };
  }, [pages, page]);

  useEffect(() => {
    if (!pages || !share) return;
    if (files.current.pages !== pages) files.current = { pages, list: [] };
    const control = new AbortController();
    setReady(files.current.list.length);
    void prepareImageFiles(pages, filename, files.current.list, control.signal, (count) => {
      if (!control.signal.aborted) setReady(count);
    }).catch((error) => { if (!control.signal.aborted) setError(errorText(error)); });
    return () => control.abort();
  }, [pages, share, filename, prepare]);

  async function shareFiles(list: File[], done: string) {
    setError(""); setStatus("");
    try {
      // No await before this call: the share sheet only opens inside the tap.
      await navigator.share({ files: list });
      if (alive.current) { setStatus(done); buzz.success(); }
      return true;
    } catch (error) {
      if (alive.current && !(error instanceof DOMException && error.name === "AbortError"))
        setError("Your phone didn't open the share sheet. Try again.");
      return false;
    }
  }

  async function saveAll() {
    if (!pages || saving) return;
    if (share) {
      if (ready < pages.count) { setError(""); setPrepare(prepare + 1); return; }
      if (await shareFiles(files.current.list, `Shared ${photos(pages.count)}`) && alive.current) setCompleted(pages.count);
      return;
    }
    const control = new AbortController();
    operation.current = control;
    const start = nextPage.current === pages.count ? 0 : nextPage.current;
    setCompleted(start); setSaving(true); setError(""); setStatus("");
    try {
      await downloadImagePages(pages, filename, start, control.signal, (count) => {
        nextPage.current = count;
        if (alive.current) setCompleted(count);
      });
      if (alive.current) { setStatus(`Saved ${photos(pages.count)} to ${isAppleMobile() ? "Files › Downloads" : "Downloads"}`); buzz.success(); }
    } catch (error) {
      if (alive.current && !control.signal.aborted) setError(errorText(error));
    } finally {
      if (alive.current) setSaving(false);
    }
  }

  async function saveCurrent() {
    if (!current || !pages || saving) return;
    const name = imageFilename(filename, page, pages.count);
    if (share) { await shareFiles([new File([current.blob], name, { type: "image/png" })], "Shared 1 photo"); return; }
    setError("");
    try {
      await downloadImageFile(current.blob, name);
      if (alive.current) setStatus(`Saved 1 photo to ${isAppleMobile() ? "Files › Downloads" : "Downloads"}`);
    } catch (error) { if (alive.current) setError(errorText(error)); }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text);
      if (alive.current) { setCopied(true); setStatus("Copied"); buzz.success(); }
    } catch { if (alive.current) { setShowText(true); setError("Select the text to copy it."); } }
  }

  const options = <Menu.Root modal={false} onOpenChange={(open) => {
    if (open) setMenuHost(trigger.current?.closest("dialog") ?? undefined);
  }}>
    <Menu.Trigger ref={trigger} className="round flat" aria-label="Report options" disabled={saving}>
      <MoreHorizontal size={20} aria-hidden="true" />
    </Menu.Trigger>
    <Menu.Portal container={menuHost}>
      <Menu.Positioner className="add-menu-positioner" align="end" sideOffset={8} positionMethod="fixed">
        <Menu.Popup className="add-menu-popup">
          <Menu.Item disabled={!current} onClick={() => void saveCurrent()}><Download size={18} aria-hidden="true" />Save this photo</Menu.Item>
          <Menu.Item onClick={() => void copyText()}>{copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}{copied ? "Copied" : "Copy text"}</Menu.Item>
          <Menu.Item onClick={() => setShowText(!showText)}><FileText size={18} aria-hidden="true" />{showText ? "View photos" : "View as text"}</Menu.Item>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
  return (
    <Sheet title="Report" onClose={onClose} action={options} className={styles.sheet} footer={
      <div className={styles.footer}>
        {error && <p className="alert" role="alert">{error}</p>}
        <p className={status && !saving ? styles.status : "sr-only"} role="status">{status}</p>
        {saving && <div className={styles.progress} role="status">
          <progress max={pages?.count} value={completed} aria-label="Saving photos" />
          <span>Saving {Math.min(completed + 1, pages!.count)} of {pages!.count}</span>
          <button type="button" className="link" onClick={() => operation.current?.abort()}>Stop</button>
        </div>}
        <button type="button" className="btn block" disabled={(!pages && !error) || saving || (share && !!pages && ready < pages.count && !error)} onClick={() => {
          if (!pages) setRetry(retry + 1);
          else void saveAll();
        }}>
          <Download size={18} aria-hidden="true" />
          {!pages ? error ? "Try again" : "Preparing…" : saving ? "Saving…"
            : share && ready < pages.count ? error ? "Try again" : `Preparing ${ready} of ${pages.count}…`
            : completed === pages.count ? "Save again" : completed > 0 ? "Resume saving" : `Save ${photos(pages.count)}`}
        </button>
        {!pages && error && <button type="button" className="link" onClick={() => void copyText()}>Copy text</button>}
        {continueLabel && <button type="button" className="btn secondary block" onClick={onClose}>{continueLabel}</button>}
      </div>
    }>
      {showText ? <div className={styles.text}><pre>{textPreview ?? text}</pre></div> :
        <div className={`report-preview ${styles.preview}`} aria-busy={!current && !error}
          onPointerDown={(event) => { swipe.current = event.clientX; }}
          onPointerUp={(event) => {
            // Swipe sideways between pages, like a photo roll.
            const start = swipe.current;
            swipe.current = null;
            if (!pages || start === null || Math.abs(event.clientX - start) < 40) return;
            const next = page + (event.clientX < start ? 1 : -1);
            if (next >= 0 && next < pages.count) { buzz.tap(); setPage(next); }
          }}
          onPointerCancel={() => { swipe.current = null; }}>
          {current ? <img src={current.url} alt={`${title} · Page ${page + 1} of ${pages!.count} · ${pages!.label(page)}`} /> : error ?
            <div className={styles.unavailable}><p>Photo unavailable</p><button type="button" className="link" onClick={() => setRetry(retry + 1)}>Try again</button></div> : <div className={styles.skeleton} aria-label="Preparing preview" />}
        </div>}
      {pages && !showText && <nav className={styles.pager} aria-label="Report pages">
        <button type="button" className="round flat" aria-label="Previous report page" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={20} aria-hidden="true" /></button>
        <span aria-live="polite" aria-label={`Page ${page + 1} of ${pages.count}. ${pages.label(page)}`}>{page + 1} of {pages.count}</span>
        <button type="button" className="round flat" aria-label="Next report page" disabled={page === pages.count - 1} onClick={() => setPage(page + 1)}><ChevronRight size={20} aria-hidden="true" /></button>
      </nav>}
    </Sheet>
  );
}
