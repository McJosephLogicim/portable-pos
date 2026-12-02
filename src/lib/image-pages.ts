/** A document renders one bounded image at a time. It never holds every PNG in memory. */
export interface ImagePages {
  count: number;
  label: (page: number) => string;
  render: (page: number, signal?: AbortSignal) => Promise<Blob>;
}

export const REPORT_PAGE_WIDTH = 540;
export const REPORT_PAGE_HEIGHT = 900;
export const REPORT_EXPORT_SCALE = 3;

/**
 * Plain ASCII only. Chrome throws away a download name with characters like "•" or "·" and saves
 * the file as "download" with no extension, which a phone's gallery doesn't treat as a photo.
 */
export function safeFileStem(name: string) {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ._,()&'-]+/g, "-")
    .replace(/\s*-[\s-]*/g, (dash) => dash.includes(" ") ? " - " : "-")
    .replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "") || "Report";
}

export function imageFilename(name: string, page: number, total: number) {
  const stem = safeFileStem(name);
  return `${stem}-page-${String(page + 1).padStart(Math.max(4, String(total).length), "0")}.png`;
}

/** Render and download one PNG at a time, resuming at the first unfinished page. */
export async function downloadImagePages(
  document: ImagePages,
  name: string,
  start: number,
  signal: AbortSignal,
  progress: (completed: number) => void,
  download: (blob: Blob, filename: string) => Promise<void> = downloadImageFile,
) {
  for (let page = start; page < document.count; page++) {
    signal.throwIfAborted();
    const blob = await document.render(page, signal);
    signal.throwIfAborted();
    await download(blob, imageFilename(name, page, document.count));
    progress(page + 1);
  }
}

export async function downloadImageFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Allow the download to start, then release it without retaining a large export in memory.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  await new Promise<void>((resolve) => setTimeout(resolve, 200));
}

type ShareNavigator = Pick<Navigator, "userAgent" | "maxTouchPoints" | "platform"> & { canShare?: Navigator["canShare"] };

/**
 * Phones only put pictures in the photo library through the share sheet (iPhone: "Save Images").
 * A download link on a phone lands in Files › Downloads instead, so phones share and computers download.
 */
export function savesThroughShareSheet(nav: ShareNavigator = navigator) {
  const phone = /iPhone|iPad|iPod|Android/i.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  if (!phone || !nav.canShare) return false;
  try {
    return nav.canShare({ files: [new File([new Uint8Array(8)], "photo.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

export function isAppleMobile(nav: Pick<Navigator, "userAgent" | "maxTouchPoints" | "platform"> = navigator) {
  return /iPhone|iPad|iPod/i.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

/** Render every page up front, so the share sheet opens inside the tap that asked for it. */
export async function prepareImageFiles(
  document: ImagePages,
  name: string,
  files: File[],
  signal: AbortSignal,
  progress: (ready: number) => void,
) {
  for (let page = files.length; page < document.count; page++) {
    signal.throwIfAborted();
    const blob = await document.render(page, signal);
    signal.throwIfAborted();
    files.push(new File([blob], imageFilename(name, page, document.count), { type: "image/png" }));
    progress(files.length);
  }
  return files;
}
