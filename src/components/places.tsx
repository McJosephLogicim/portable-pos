"use client";

import { blocked } from "@/lib/reject";
import { useEffect, useRef, useState } from "react";
import { LocateFixed, MapPin, Search } from "lucide-react";
import { distanceKm } from "@/lib/team";
import type { Place } from "@/lib/types";
import { Sheet } from "./ui";

/* Search, reverse geocoding, and map tiles use OpenStreetMap data. */
const SEARCH = "https://photon.komoot.io/api/";
const REVERSE = new URL("/reverse", SEARCH);
const TILE = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;

type Point = { lat: number; lon: number };

/** Where to center searches before the phone shares its location. */
const zoneCenters: Record<string, Point> = {
  "Asia/Manila": { lat: 14.5995, lon: 120.9842 },
  "Asia/Singapore": { lat: 1.3521, lon: 103.8198 },
  "Asia/Jakarta": { lat: -6.2088, lon: 106.8456 },
  "Asia/Kuala_Lumpur": { lat: 3.139, lon: 101.6869 },
  "Asia/Bangkok": { lat: 13.7563, lon: 100.5018 },
  "Asia/Ho_Chi_Minh": { lat: 10.8231, lon: 106.6297 },
};

interface Feature {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
  };
}

function toPlace(f: Feature): Place | null {
  const p = f.properties;
  const [lon, lat] = f.geometry.coordinates;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const name = p.name || street || p.city;
  if (!name) return null;
  const address = [street !== name ? street : "", p.district, p.city !== name ? p.city : "", p.city ? "" : p.state]
    .filter(Boolean)
    .join(", ");
  return { name, address: address || p.country, lat, lon };
}

async function placeAtPin(point: Point, signal: AbortSignal): Promise<Place> {
  const coordinates = { name: `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`, ...point };
  if (!navigator.onLine) return coordinates;
  const url = new URL(REVERSE);
  url.searchParams.set("lat", String(point.lat));
  url.searchParams.set("lon", String(point.lon));
  url.searchParams.set("limit", "1");
  url.searchParams.set("radius", "0.25");
  url.searchParams.set("lang", "en");
  try {
    const response = await fetch(url, { signal });
    if (response.ok) {
      const data = (await response.json()) as { features: Feature[] };
      const match = data.features[0] && toPlace(data.features[0]);
      if (match) return { ...match, ...point };
    }
  } catch {
    // The pin can still be used when reverse geocoding is unavailable.
  }
  return coordinates;
}

export function distanceText(km: number) {
  if (km < 0.1) return "<0.1 km";
  if (km < 10) return km.toFixed(1) + " km";
  return Math.round(km) + " km";
}

const tileX = (lon: number, n: number) => ((lon + 180) / 360) * n;
const tileY = (lat: number, n: number) => {
  const rad = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
};
const toPoint = (fx: number, fy: number, n: number): Point => ({
  lon: Math.round((((((fx / n) * 360) % 360) + 360) % 360 - 180) * 1e6) / 1e6,
  lat: Math.round(((Math.atan(Math.sinh(Math.PI * (1 - (2 * fy) / n))) * 180) / Math.PI) * 1e6) / 1e6,
});

/**
 * A small map centered on a point, drawn from standard tiles so it needs no SDK or key.
 * With onMove, the pin stays in the middle: drag the map under it, or tap a spot to put the
 * pin there.
 */
export function MapPreview({
  lat,
  lon,
  height = 180,
  zoom = 16,
  onMove,
}: Point & { height?: number; zoom?: number; onMove?: (point: Point) => void }) {
  const n = 2 ** zoom;
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const fx = tileX(lon, n) - (drag?.x ?? 0) / 256;
  const fy = tileY(lat, n) - (drag?.y ?? 0) / 256;
  const tx = Math.floor(fx);
  const ty = Math.floor(fy);
  const tiles: { x: number; y: number; left: number; top: number }[] = [];
  for (let dx = -2; dx <= 2; dx++)
    for (let dy = -1; dy <= 1; dy++)
      tiles.push({
        x: (((tx + dx) % n) + n) % n,
        y: ty + dy,
        left: (tx + dx - fx) * 256,
        top: (ty + dy - fy) * 256,
      });
  const finish = (x: number, y: number) => {
    const s = start.current;
    start.current = null;
    if (!s || !onMove) return;
    const moved = Math.hypot(x - s.x, y - s.y);
    setDrag(null);
    if (moved > 6) {
      onMove(toPoint(tileX(lon, n) - (x - s.x) / 256, tileY(lat, n) - (y - s.y) / 256, n));
    } else {
      // A tap: put the pin where the finger landed.
      const box = ref.current!.getBoundingClientRect();
      onMove(toPoint(tileX(lon, n) + (x - box.left - box.width / 2) / 256, tileY(lat, n) + (y - box.top - box.height / 2) / 256, n));
    }
  };
  return (
    <div
      ref={ref}
      className={"map" + (onMove ? " movable" : "")}
      style={{ height }}
      role="img"
      aria-label={onMove ? "Map. Drag it or tap a spot to move the pin." : "Map of the location"}
      onPointerDown={onMove ? (e) => {
        if ((e.target as HTMLElement).closest("a")) return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
      } : undefined}
      onPointerMove={onMove ? (e) => {
        const s = start.current;
        if (!s || s.id !== e.pointerId) return;
        if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 6) setDrag({ x: e.clientX - s.x, y: e.clientY - s.y });
      } : undefined}
      onPointerUp={onMove ? (e) => finish(e.clientX, e.clientY) : undefined}
      onPointerCancel={onMove ? () => {
        start.current = null;
        setDrag(null);
      } : undefined}
    >
      <div className="map-tiles">
        {tiles
          .filter((t) => t.y >= 0 && t.y < n)
          .map((t) => (
            <img
              key={t.x + ":" + t.y}
              src={TILE(zoom, t.x, t.y)}
              alt=""
              width={256}
              height={256}
              draggable={false}
              loading="lazy"
              onError={(e) => (e.currentTarget.style.visibility = "hidden")}
              style={{ transform: `translate(${t.left}px, ${t.top}px)` }}
            />
          ))}
      </div>
      <span className={"map-pin" + (drag ? " lifted" : "")} aria-hidden="true">
        <MapPin size={20} strokeWidth={2.2} />
      </span>
      <a
        className="map-credit"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
      >
        © OpenStreetMap
      </a>
    </div>
  );
}

export function mapsLink(place: Place) {
  return place.lat !== undefined && place.lon !== undefined
    ? `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        [place.name, place.address].filter(Boolean).join(", "),
      )}`;
}

/** Search like a phone's location tag: a list with distances, then a map to confirm. */
export function LocationPicker({
  recent,
  timeZone,
  onPick,
  onClose,
  purpose = "The shift will show up here",
}: {
  /** What picking it is for, shown above the pin. */
  purpose?: string;
  recent: Place[];
  timeZone: string;
  onPick: (place: Place) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [here, setHere] = useState<Point | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState("");
  const [results, setResults] = useState<Place[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [selection, setSelection] = useState<{ origin: Point; pin: Point; place?: Place } | null>(null);
  const [pinLabel, setPinLabel] = useState<{ pin: Point; place: Place } | null>(null);
  const lookupPin = selection && !selection.place ? selection.pin : null;
  const preview = selection?.place
    ? { ...selection.place, ...selection.pin }
    : lookupPin && pinLabel?.pin === lookupPin ? pinLabel.place : null;
  const moved = selection && (selection.origin.lat !== selection.pin.lat || selection.origin.lon !== selection.pin.lon);
  const seq = useRef(0);
  const locationRequest = useRef(0);
  const center = here ?? zoneCenters[timeZone];

  useEffect(() => {
    if (!lookupPin) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    void placeAtPin(lookupPin, signal).then((place) => {
      if (!controller.signal.aborted) setPinLabel({ pin: lookupPin, place });
    });
    return () => controller.abort();
  }, [lookupPin]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setStatus("idle");
      return;
    }
    const id = ++seq.current;
    if (!navigator.onLine) {
      setResults([]);
      setStatus("error");
      return;
    }
    setStatus("loading");
    const timer = setTimeout(async () => {
      try {
        const url = new URL(SEARCH);
        url.searchParams.set("q", q);
        url.searchParams.set("limit", "10");
        url.searchParams.set("lang", "en");
        if (center) {
          url.searchParams.set("lat", String(center.lat));
          url.searchParams.set("lon", String(center.lon));
        }
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw Error();
        const data = (await response.json()) as { features: Feature[] };
        if (id !== seq.current) return;
        const seen = new Set<string>();
        setResults(
          data.features
            .map(toPlace)
            .filter((p): p is Place => {
              if (!p) return false;
              const key = p.name + "|" + p.address;
              if (seen.has(key)) return false;
              seen.add(key);
              return true;
            }),
        );
        setStatus("idle");
      } catch {
        if (id === seq.current) setStatus("error");
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, center?.lat, center?.lon]);

  function showPreview(point: Point, place?: Place) {
    locationRequest.current += 1;
    setLocating(false);
    setLocateError("");
    setSelection({ origin: point, pin: point, place });
  }

  function locate() {
    setLocateError("");
    if (!navigator.geolocation) {
      setLocateError("This phone can't share its location here.");
      return;
    }
    const request = ++locationRequest.current;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (request !== locationRequest.current) return;
        const point = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setHere(point);
        showPreview(point);
      },
      (e) => {
        if (request !== locationRequest.current) return;
        setLocating(false);
        setLocateError(e.code === e.PERMISSION_DENIED
          ? "Location is blocked. Allow it for this site in your browser settings, then try again."
          : "Couldn't find you. Try again outside or with a connection.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 300000 },
    );
  }

  const typed = query.trim();
  const list = typed.length < 2 ? recent : status === "error"
    ? recent.filter((p) => [p.name, p.address].join(" ").toLowerCase().includes(typed.toLowerCase()))
    : results;
  const away = (p: Place) =>
    here && p.lat !== undefined && p.lon !== undefined
      ? distanceText(distanceKm(here, { lat: p.lat, lon: p.lon }))
      : "";

  return (
    <>
      <Sheet
        title="Location"
        onClose={onClose}
      >
        <div className="search-field">
          <Search size={18} aria-hidden="true" />
          <input
            className="input"
            type="search"
            autoFocus
            enterKeyHint="search"
            aria-label="Search places"
            placeholder="Mall, park or address"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="location-action">
          <button type="button" className="chip-button" disabled={locating} onClick={locate}>
            <LocateFixed size={15} strokeWidth={2} aria-hidden="true" />
            {locating ? "Finding you…" : "My location"}
          </button>
          {locateError && <p className="label" role="alert">{locateError}</p>}
        </div>
        <div className="place-list" role="listbox" aria-label="Places">
          {typed.length < 2 && recent.length > 0 && <p className="group-title">Used before</p>}
          {list.map((p, i) => {
            const distance = away(p);
            return (
              <button
                key={p.name + (p.address ?? "") + i}
                type="button"
                role="option"
                aria-selected={false}
                className="place-row"
                onClick={() => {
                  if (p.lat === undefined || p.lon === undefined) return onPick(p);
                  showPreview({ lat: p.lat, lon: p.lon }, p.name === "My location" ? undefined : p);
                }}
              >
                <span className="ellipsis strong-ish">{p.name}</span>
                <span className="label ellipsis">
                  {[distance, p.address].filter(Boolean).join(" · ") || "No map pin"}
                </span>
              </button>
            );
          })}
          {status === "loading" && !results.length && <p className="label pad-y">Searching…</p>}
          {status === "error" && (
            <p className="label pad-y">Choose a saved place or use the name you typed.</p>
          )}
          {status === "idle" && typed.length >= 2 && !results.length && (
            <p className="label pad-y">No places found.</p>
          )}
          {typed.length === 0 && !recent.length && (
            <p className="label pad-y">
              Type the venue, like a mall, park or street.
            </p>
          )}
          {typed.length >= 2 && (
            <button type="button" className="place-row" onClick={() => onPick({ name: typed.slice(0, 160) })}>
              <span className="ellipsis">Use “{typed}”</span>
              <span className="label">Without a map pin</span>
            </button>
          )}
        </div>
      </Sheet>
      {selection && (
        <Sheet
          title="Map preview"
          onClose={() => setSelection(null)}
          help="Not quite right? Drag the map or tap the exact spot to move the pin."
          footer={
            <button className="btn block" {...blocked(!preview && "Choose a location first.")} onClick={() => preview && onPick(preview)}>
              Use this location
            </button>
          }
        >
          <div className="stack gap-4" style={{ textAlign: "center" }} aria-live="polite">
            <p className="label">{purpose}</p>
            <p className="strong">{preview?.name ?? "Finding the place…"}</p>
            {preview?.address && <p className="label">{preview.address}</p>}
          </div>
          <MapPreview
            lat={selection.pin.lat}
            lon={selection.pin.lon}
            height={280}
            onMove={(pin) => setSelection({ ...selection, pin })}
          />
          {moved && (
            <p className="label" style={{ textAlign: "center" }}>
              Pin moved. Drag again or tap to fine-tune.
            </p>
          )}
        </Sheet>
      )}
    </>
  );
}
