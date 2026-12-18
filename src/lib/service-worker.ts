import { cashPhotos } from "./cash";
import { appIcons, emptyStateObjects, leaderboardCrown, popoLoading, popoPoses } from "./app-brand";

/** "unsupported": this browser can't run the app offline. "server": the app couldn't be downloaded. */
export type OfflineResult = "ready" | "unsupported" | "server";

let preparing: Promise<OfflineResult> | undefined;

async function prepare(publicPhotos: string): Promise<OfflineResult> {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return "unsupported";
  // An update check can fail while the server is down. A phone saved earlier is still ready.
  const registered = await navigator.serviceWorker
    .register("/sw.js", { scope: "/", updateViaCache: "none" })
    .catch(() => navigator.serviceWorker.getRegistration("/"));
  if (!registered) return "server";
  // Browsers decide whether this install qualifies for storage protected from eviction.
  void navigator.storage?.persist?.().catch(() => false);
  const registration = await navigator.serviceWorker.ready;
  const worker = registration.active;
  if (!worker) return "server";
  const resources = [
    ...Object.values(appIcons),
    ...Object.values(popoPoses),
    ...Object.values(emptyStateObjects),
    leaderboardCrown,
    popoLoading.poster,
    ...(!matchMedia("(prefers-reduced-motion: reduce)").matches ? [popoLoading.wave] : []),
    "/manifest.webmanifest",
    ...cashPhotos,
    ...publicPhotos.split(",").filter(Boolean),
    "/payment-icons/gcash.png",
    "/payment-icons/maya.svg",
    ...performance.getEntriesByType("resource").map((entry) => entry.name),
    ...Array.from(document.images, (img) => img.currentSrc || img.src).filter(
      Boolean,
    ),
  ];
  return new Promise<OfflineResult>((resolve) => {
    const channel = new MessageChannel();
    function finish(ready: boolean) {
      clearTimeout(timer);
      channel.port1.close();
      resolve(ready ? "ready" : "server");
    }
    const timer = setTimeout(() => finish(false), 30000);
    channel.port1.onmessage = (event) => finish(event.data?.ready === true);
    worker.postMessage({ type: "PREPARE_REGISTER", resources }, [
      channel.port2,
    ]);
  });
}

export function prepareOffline(publicPhotos = ""): Promise<OfflineResult> {
  if (!preparing) {
    preparing = prepare(publicPhotos)
      .catch((): OfflineResult => "server")
      .finally(() => {
        preparing = undefined;
      });
  }
  return preparing;
}

export function offlineProblem(result: OfflineResult) {
  return result === "unsupported"
    ? "This browser can't keep the till working offline. Open the app in Safari or Chrome, not inside another app."
    : "Couldn't save the app on this phone for offline use. The POS server may be down. Try again in a few minutes.";
}
