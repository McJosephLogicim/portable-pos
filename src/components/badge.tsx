"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Flame } from "lucide-react";
import { achievements, type AchievementId } from "@/lib/achievements";
import { buzz } from "./ui";
import styles from "./badge.module.css";

/** Every badge is a hexagon with its own colour and a small drawn picture. The level shows as a number. */
interface Palette {
  light: string;
  base: string;
  dark: string;
  /** A pale tint for the picture's details. */
  soft: string;
  white: string;
}
const colours: Record<AchievementId, Palette> = {
  shifts: { light: "#4fd58a", base: "#1fae60", dark: "#0f7a43", soft: "#c9f2da", white: "#ffffff" },
  quotas: { light: "#ff8a78", base: "#e5412f", dark: "#a8281b", soft: "#ffd3cc", white: "#ffffff" },
  steady: { light: "#6db4ff", base: "#2f7de1", dark: "#1d519f", soft: "#cfe4ff", white: "#ffffff" },
  hotStreak: { light: "#ffc24a", base: "#ff8a1c", dark: "#d25a08", soft: "#ffe2a8", white: "#ffffff" },
  explorer: { light: "#3fdccb", base: "#12a89a", dark: "#0a7168", soft: "#c4f3ee", white: "#ffffff" },
  allRounder: { light: "#b79bff", base: "#7b57e6", dark: "#5333b0", soft: "#ddd0ff", white: "#ffffff" },
  topMonth: { light: "#ffe066", base: "#f5b50f", dark: "#bd8200", soft: "#fff0b3", white: "#ffffff" },
};
const locked: Palette = { light: "#e6e6e6", base: "#d2d2d2", dark: "#b4b4b4", soft: "#ececec", white: "#f8f8f8" };

/** The picture inside the hexagon, drawn on a 48 by 48 canvas. */
const pictures: Record<AchievementId, (c: Palette) => ReactNode> = {
  // A market stall: striped awning over a counter.
  shifts: (c) => (
    <>
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={12 + i * 6} y={13} width={6} height={8} fill={i % 2 ? c.soft : c.white} />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <circle key={i} cx={15 + i * 6} cy={21} r={3} fill={i % 2 ? c.soft : c.white} />
      ))}
      <rect x={14} y={26} width={20} height={10} rx={1.8} fill={c.white} />
      <rect x={18.5} y={29} width={11} height={4} rx={1} fill={c.base} />
    </>
  ),
  // A bullseye with an arrow in it.
  quotas: (c) => (
    <>
      <circle cx={23} cy={25} r={12} fill={c.white} />
      <circle cx={23} cy={25} r={8.6} fill={c.base} />
      <circle cx={23} cy={25} r={5.4} fill={c.white} />
      <circle cx={23} cy={25} r={2.4} fill={c.dark} />
      <path d="M23 25 L35 13" stroke={c.dark} strokeWidth={2.2} strokeLinecap="round" />
      <path d="M31.6 12.4 L35.6 12.4 L35.6 16.4 M32.6 15.4 L28.8 13.6 M32.6 15.4 L34.4 19.2" stroke={c.white} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  ),
  // A calendar ticked off.
  steady: (c) => (
    <>
      <rect x={13} y={15} width={22} height={20} rx={3.2} fill={c.white} />
      <path d="M13 21 V18.2 A3.2 3.2 0 0 1 16.2 15 H31.8 A3.2 3.2 0 0 1 35 18.2 V21 Z" fill={c.dark} />
      <rect x={18} y={11.5} width={3} height={6} rx={1.5} fill={c.white} />
      <rect x={27} y={11.5} width={3} height={6} rx={1.5} fill={c.white} />
      <path d="M18.5 28.6 L22.6 32.4 L30 24.6" stroke={c.base} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  ),
  // A flame with a glowing core.
  hotStreak: (c) => (
    <>
      <path d="M24 10.5 C25 17 32.5 19 32.5 27.5 C32.5 32.7 28.8 36.5 24 36.5 C19.2 36.5 15.5 32.7 15.5 27.5 C15.5 23.4 18.3 21.4 19.4 18 C21 20.2 22 20.2 22.6 18.4 C23.6 16 23.6 13.4 24 10.5 Z" fill={c.white} />
      <path d="M24 22.5 C25.2 26.4 28.2 27.4 28.2 30.8 C28.2 33.3 26.4 35 24 35 C21.6 35 19.8 33.3 19.8 30.8 C19.8 27.8 23 26.6 24 22.5 Z" fill={c.soft} />
      <path d="M24 28.6 C24.8 30.4 26 30.9 26 32.4 C26 33.6 25.1 34.4 24 34.4 C22.9 34.4 22 33.6 22 32.4 C22 30.9 23.4 30.2 24 28.6 Z" fill={c.base} />
    </>
  ),
  // A compass.
  explorer: (c) => (
    <>
      <circle cx={24} cy={24} r={13} fill={c.white} />
      <circle cx={24} cy={24} r={10.2} fill="none" stroke={c.soft} strokeWidth={1.6} />
      {[[24, 12.6], [35.4, 24], [24, 35.4], [12.6, 24]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={1.1} fill={c.dark} />)}
      <path d="M30.5 17.5 L26.4 26.4 L17.5 30.5 L21.6 21.6 Z" fill={c.base} />
      <path d="M21.6 21.6 L26.4 26.4 L17.5 30.5 Z" fill={c.dark} opacity={0.45} />
      <circle cx={24} cy={24} r={1.7} fill={c.white} />
    </>
  ),
  // A wheel split into three roles.
  allRounder: (c) => (
    <>
      <path d="M24 24 L24 11.5 A12.5 12.5 0 0 1 34.8 30.25 Z" fill={c.white} />
      <path d="M24 24 L34.8 30.25 A12.5 12.5 0 0 1 13.2 30.25 Z" fill={c.soft} />
      <path d="M24 24 L13.2 30.25 A12.5 12.5 0 0 1 24 11.5 Z" fill={c.dark} />
      <circle cx={24} cy={24} r={4.2} fill={c.white} />
      <circle cx={24} cy={24} r={2} fill={c.base} />
    </>
  ),
  // A trophy with a star.
  topMonth: (c) => (
    <>
      <path d="M16 15.5 H11.8 C11.8 21.6 13.8 23.6 17 23.6" fill="none" stroke={c.white} strokeWidth={2.2} strokeLinecap="round" />
      <path d="M32 15.5 H36.2 C36.2 21.6 34.2 23.6 31 23.6" fill="none" stroke={c.white} strokeWidth={2.2} strokeLinecap="round" />
      <path d="M16 12.5 H32 V21 C32 25.8 28.5 29.2 24 29.2 C19.5 29.2 16 25.8 16 21 Z" fill={c.white} />
      <rect x={22.4} y={29} width={3.2} height={4.4} fill={c.white} />
      <rect x={17.5} y={33.2} width={13} height={3.6} rx={1.4} fill={c.white} />
      <path d="M24 15.6 L25.4 18.6 L28.6 19 L26.2 21.2 L26.9 24.4 L24 22.8 L21.1 24.4 L21.8 21.2 L19.4 19 L22.6 18.6 Z" fill={c.base} />
    </>
  ),
};

export function badgeName(id: AchievementId, level: number) {
  const def = achievements.find((a) => a.id === id)!;
  return def.names[Math.min(Math.max(level, 1), def.names.length) - 1];
}

/** A badge: a coloured hexagon with a picture. Not earned yet, it is grey. */
export function BadgeMark({ id, level, size = "large", locked: isLocked = !level }: {
  id: AchievementId;
  level: number;
  /** Not earned yet: greyed out. */
  locked?: boolean;
  size?: "large" | "small" | "tiny";
  tone?: "light" | "dark";
}) {
  const gradient = useId();
  const c = isLocked ? locked : colours[id];
  const goals = achievements.find((a) => a.id === id)!.goals.length;
  return (
    <span className={styles.badge} data-size={size} data-locked={isLocked ? "" : undefined} aria-hidden="true">
      <svg viewBox="0 0 48 48" className={styles.hex}>
        <defs>
          <linearGradient id={gradient} x1="8" y1="4" x2="40" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor={c.light} />
            <stop offset="1" stopColor={c.base} />
          </linearGradient>
        </defs>
        <polygon points="24,5 40.3,14.5 40.3,33.5 24,43 7.7,33.5 7.7,14.5" fill={`url(#${gradient})`} stroke={`url(#${gradient})`} strokeWidth={4} strokeLinejoin="round" />
        <path d="M24 3.2 L41.9 13.6 L24 24.6 L6.1 13.6 Z" fill="#fff" opacity={isLocked ? 0.25 : 0.16} />
        <polygon points="24,5 40.3,14.5 40.3,33.5 24,43 7.7,33.5 7.7,14.5" fill="none" stroke={c.dark} strokeWidth={1} strokeLinejoin="round" opacity={isLocked ? 0.35 : 0.5} />
        <g transform="translate(24 24) scale(0.9) translate(-24 -24)">{pictures[id](c)}</g>
      </svg>
      {size !== "tiny" && !isLocked && goals > 1 && level > 1 && <span className={styles.level}>{level}</span>}
    </span>
  );
}

/** A tappable badge: the icon alone, and a small label with its name appears on tap. */
export function BadgeButton({ id, level, size = "large", tone = "light", detail }: {
  id: AchievementId;
  level: number;
  size?: "large" | "small" | "tiny";
  tone?: "light" | "dark";
  /** A second line in the label, like the date it was earned. */
  detail?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const tip = useId();
  const name = badgeName(id, level);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    const timer = setTimeout(() => setOpen(false), 3000);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <span className={styles.wrap} ref={root}>
      <button
        type="button"
        className={styles.button}
        aria-label={name}
        aria-describedby={open ? tip : undefined}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          buzz.tap();
          setOpen((v) => !v);
        }}
      >
        <BadgeMark id={id} level={level} size={size} tone={tone} />
      </button>
      {open && (
        <span id={tip} role="tooltip" className={styles.tip} data-tone={tone}>
          <span>{name}</span>
          {detail && <span className={styles.tipDetail}>{detail}</span>}
        </span>
      )}
    </span>
  );
}

/** A week streak as a flame and a number. */
export function StreakMark({ weeks, tone = "light" }: { weeks: number; tone?: "light" | "dark" }) {
  return (
    <span className={styles.streak} data-tone={tone} aria-label={`${weeks}-week streak`}>
      <Flame size={13} strokeWidth={2} aria-hidden="true" />
      {weeks}
    </span>
  );
}
