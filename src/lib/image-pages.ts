/** A document renders one bounded image at a time. It never holds every PNG in memory. */
export interface ImagePages {
  count: number;
  label: (page: number) => string;
  render: (page: number, signal?: AbortSignal) => Promise<Blob>;
}

export const REPORT_PAGE_WIDTH = 540;
export const REPORT_PAGE_HEIGHT = 900;
export const REPORT_EXPORT_SCALE = 3;

export function imageFilename(name: string, page: number, total: number) {
  const stem = name.replace(/[\\/:*?"<>|]/g, "-");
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
