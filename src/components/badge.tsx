"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Flame } from "lucide-react";
import { achievements, type AchievementId } from "@/lib/achievements";
import { buzz } from "./ui";
import styles from "./badge.module.css";

/** Every badge is a hexagon with its own colour and a small drawn picture. Every level has its own picture. */
interface Palette {
  light: string;
  base: string;
  dark: string;
  /** A pale tint for the picture's details. */
  soft: string;
  white: string;
  /** Gold details; grey when locked. */
  gold: string;
}
const colours: Record<AchievementId, Palette> = {
  shifts: { light: "#4fd58a", base: "#1fae60", dark: "#0f7a43", soft: "#c9f2da", white: "#ffffff", gold: "#ffd84a" },
  quotas: { light: "#ff8a78", base: "#e5412f", dark: "#a8281b", soft: "#ffd3cc", white: "#ffffff", gold: "#ffd84a" },
  steady: { light: "#6db4ff", base: "#2f7de1", dark: "#1d519f", soft: "#cfe4ff", white: "#ffffff", gold: "#ffd84a" },
  hotStreak: { light: "#ffc24a", base: "#ff8a1c", dark: "#d25a08", soft: "#ffe2a8", white: "#ffffff", gold: "#ffd84a" },
  explorer: { light: "#3fdccb", base: "#12a89a", dark: "#0a7168", soft: "#c4f3ee", white: "#ffffff", gold: "#ffd84a" },
  allRounder: { light: "#b79bff", base: "#7b57e6", dark: "#5333b0", soft: "#ddd0ff", white: "#ffffff", gold: "#ffd84a" },
  topMonth: { light: "#ffe066", base: "#f5b50f", dark: "#bd8200", soft: "#fff0b3", white: "#ffffff", gold: "#ffd84a" },
};
const locked: Palette = { light: "#e6e6e6", base: "#d2d2d2", dark: "#b4b4b4", soft: "#ececec", white: "#f8f8f8", gold: "#d6d6d6" };

/** Rounded, so the server and the browser draw the same numbers. */
const pt = (n: number) => n.toFixed(2);

/** A four-point sparkle. */
function Spark({ x, y, r, fill }: { x: number; y: number; r: number; fill: string }) {
  return <path d={`M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r} Z`} fill={fill} />;
}

function Stall({ c, bunting = false }: { c: Palette; bunting?: boolean }) {
  return (
    <>
      {bunting && (
        <>
          <path d="M10 11 Q24 16 38 11" fill="none" stroke={c.soft} strokeWidth={1.2} />
          {[15, 21, 27, 33].map((x, i) => (
            <path key={x} d={`M${x - 1.8} ${12.6 + (i === 1 || i === 2 ? 1.2 : 0)} L${x + 1.8} ${12.6 + (i === 1 || i === 2 ? 1.2 : 0)} L${x} ${16.4 + (i === 1 || i === 2 ? 1.2 : 0)} Z`} fill={i % 2 ? c.gold : c.white} />
          ))}
        </>
      )}
      {[0, 1, 2, 3].map((i) => <rect key={i} x={12 + i * 6} y={bunting ? 17 : 13} width={6} height={bunting ? 6 : 8} fill={i % 2 ? c.soft : c.white} />)}
      {[0, 1, 2, 3].map((i) => <circle key={i} cx={15 + i * 6} cy={bunting ? 23 : 21} r={3} fill={i % 2 ? c.soft : c.white} />)}
      <rect x={14} y={bunting ? 29 : 26} width={20} height={bunting ? 8 : 10} rx={1.8} fill={c.white} />
      <rect x={18.5} y={bunting ? 31.4 : 29} width={11} height={bunting ? 3.2 : 4} rx={1} fill={c.base} />
    </>
  );
}

function Shop({ c, big = false }: { c: Palette; big?: boolean }) {
  return (
    <>
      <path d={big ? "M11 22 L24 14 L37 22 Z" : "M11 20 L24 11.5 L37 20 Z"} fill={c.soft} />
      <rect x={13.5} y={big ? 22 : 20} width={21} height={big ? 14 : 16} fill={c.white} />
      <rect x={21} y={big ? 28 : 27} width={6} height={big ? 8 : 9} rx={1} fill={c.base} />
      <rect x={15.5} y={big ? 24.4 : 23} width={4.4} height={4.2} rx={0.8} fill={c.soft} />
      <rect x={28.1} y={big ? 24.4 : 23} width={4.4} height={4.2} rx={0.8} fill={c.soft} />
    </>
  );
}

function FlamePicture({ c, scale = 1, y = 0 }: { c: Palette; scale?: number; y?: number }) {
  return (
    <g transform={`translate(24 ${36.5 + y}) scale(${scale}) translate(-24 -36.5)`}>
      <path d="M24 10.5 C25 17 32.5 19 32.5 27.5 C32.5 32.7 28.8 36.5 24 36.5 C19.2 36.5 15.5 32.7 15.5 27.5 C15.5 23.4 18.3 21.4 19.4 18 C21 20.2 22 20.2 22.6 18.4 C23.6 16 23.6 13.4 24 10.5 Z" fill={c.white} />
      <path d="M24 22.5 C25.2 26.4 28.2 27.4 28.2 30.8 C28.2 33.3 26.4 35 24 35 C21.6 35 19.8 33.3 19.8 30.8 C19.8 27.8 23 26.6 24 22.5 Z" fill={c.soft} />
      <path d="M24 28.6 C24.8 30.4 26 30.9 26 32.4 C26 33.6 25.1 34.4 24 34.4 C22.9 34.4 22 33.6 22 32.4 C22 30.9 23.4 30.2 24 28.6 Z" fill={c.base} />
    </g>
  );
}

function Target({ c, y = 25, r = 12 }: { c: Palette; y?: number; r?: number }) {
  const k = r / 12;
  return (
    <>
      <circle cx={23} cy={y} r={12 * k} fill={c.white} />
      <circle cx={23} cy={y} r={8.6 * k} fill={c.base} />
      <circle cx={23} cy={y} r={5.4 * k} fill={c.white} />
      <circle cx={23} cy={y} r={2.4 * k} fill={c.dark} />
    </>
  );
}

function Arrow({ c, flip = false }: { c: Palette; flip?: boolean }) {
  return (
    <g transform={flip ? "translate(46 0) scale(-1 1)" : undefined}>
      <path d="M23 25 L35 13" stroke={c.dark} strokeWidth={2.2} strokeLinecap="round" />
      <path d="M31.6 12.4 L35.6 12.4 L35.6 16.4 M32.6 15.4 L28.8 13.6 M32.6 15.4 L34.4 19.2" stroke={c.white} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </g>
  );
}

function Calendar({ c, x = 13, y = 15, check = true, back = false }: { c: Palette; x?: number; y?: number; check?: boolean; back?: boolean }) {
  return (
    <g transform={`translate(${x - 13} ${y - 15})`} opacity={back ? 0.7 : 1}>
      <rect x={13} y={15} width={22} height={20} rx={3.2} fill={back ? c.soft : c.white} />
      <path d="M13 21 V18.2 A3.2 3.2 0 0 1 16.2 15 H31.8 A3.2 3.2 0 0 1 35 18.2 V21 Z" fill={c.dark} />
      <rect x={18} y={11.5} width={3} height={6} rx={1.5} fill={back ? c.soft : c.white} />
      <rect x={27} y={11.5} width={3} height={6} rx={1.5} fill={back ? c.soft : c.white} />
      {check && <path d="M18.5 28.6 L22.6 32.4 L30 24.6" stroke={c.base} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />}
    </g>
  );
}

function Trophy({ c }: { c: Palette }) {
  return (
    <>
      <path d="M16 15.5 H11.8 C11.8 21.6 13.8 23.6 17 23.6" fill="none" stroke={c.white} strokeWidth={2.2} strokeLinecap="round" />
      <path d="M32 15.5 H36.2 C36.2 21.6 34.2 23.6 31 23.6" fill="none" stroke={c.white} strokeWidth={2.2} strokeLinecap="round" />
      <path d="M16 12.5 H32 V21 C32 25.8 28.5 29.2 24 29.2 C19.5 29.2 16 25.8 16 21 Z" fill={c.white} />
      <rect x={22.4} y={29} width={3.2} height={4.4} fill={c.white} />
      <rect x={17.5} y={33.2} width={13} height={3.6} rx={1.4} fill={c.white} />
      <path d="M24 15.6 L25.4 18.6 L28.6 19 L26.2 21.2 L26.9 24.4 L24 22.8 L21.1 24.4 L21.8 21.2 L19.4 19 L22.6 18.6 Z" fill={c.base} />
    </>
  );
}

/**
 * The picture inside the hexagon, drawn on a 48 by 48 canvas. Every level has its own, and each
 * is a step up from the one before: a seedling grows into a shop, one flame into a fireball.
 */
const pictures: Record<AchievementId, (c: Palette, level: number) => ReactNode> = {
  shifts: (c, level) => {
    if (level <= 1)
      return (
        <>
          <ellipse cx={24} cy={34.5} rx={10} ry={3.2} fill={c.white} />
          <path d="M24 33 V24" stroke={c.white} strokeWidth={2.2} strokeLinecap="round" />
          <path d="M24 26 C24 20 19 17.5 14.5 18.5 C14.5 24 19 27.5 24 26 Z" fill={c.white} />
          <path d="M24 23.6 C24 17.6 28 14.6 33.5 15.6 C33.5 21.4 29 25 24 23.6 Z" fill={c.soft} />
        </>
      );
    if (level === 2) return <Stall c={c} />;
    if (level === 3) return <Stall c={c} bunting />;
    if (level === 4) return <Shop c={c} />;
    return (
      <>
        <path d="M9.5 36 C5.5 28 7.5 19.5 12.5 14.5" fill="none" stroke={c.white} strokeWidth={2} strokeLinecap="round" />
        <path d="M38.5 36 C42.5 28 40.5 19.5 35.5 14.5" fill="none" stroke={c.white} strokeWidth={2} strokeLinecap="round" />
        <Shop c={c} big />
        <path d="M24 5.2 L25.6 8.8 L29.4 9.2 L26.6 11.8 L27.3 15.6 L24 13.7 L20.7 15.6 L21.4 11.8 L18.6 9.2 L22.4 8.8 Z" fill={c.gold} />
      </>
    );
  },
  quotas: (c, level) => {
    if (level <= 1)
      return (
        <>
          <Target c={c} />
          <Arrow c={c} />
        </>
      );
    if (level === 2)
      return (
        <>
          <Target c={c} />
          <Arrow c={c} />
          <g transform="translate(0 50) scale(1 -1)"><Arrow c={c} /></g>
        </>
      );
    if (level === 3)
      return (
        <>
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i / 12) * Math.PI * 2;
            return <path key={i} d={`M${pt(23 + Math.cos(a) * 14.5)} ${pt(25 + Math.sin(a) * 14.5)} L${pt(23 + Math.cos(a) * 17.5)} ${pt(25 + Math.sin(a) * 17.5)}`} stroke={c.soft} strokeWidth={1.8} strokeLinecap="round" />;
          })}
          <Target c={c} r={11} />
          <Arrow c={c} />
          <Spark x={36} y={34} r={3.4} fill={c.gold} />
        </>
      );
    return (
      <>
        <Target c={c} y={29} r={9.5} />
        <path d="M14 12 L18 17.4 L24 9.6 L30 17.4 L34 12 L33 21 H15 Z" fill={c.gold} />
        <circle cx={14} cy={11.6} r={1.5} fill={c.white} />
        <circle cx={24} cy={9} r={1.7} fill={c.white} />
        <circle cx={34} cy={11.6} r={1.5} fill={c.white} />
        <path d="M23 29 L33 19" stroke={c.dark} strokeWidth={2} strokeLinecap="round" />
      </>
    );
  },
  steady: (c, level) => {
    if (level <= 1) return <Calendar c={c} />;
    if (level === 2)
      return (
        <>
          <Calendar c={c} x={9} y={11} check={false} back />
          <Calendar c={c} x={15} y={17} />
        </>
      );
    if (level === 3)
      return (
        <>
          <circle cx={34} cy={14} r={3.4} fill={c.gold} />
          <path d="M8.5 36 L19 17.5 L24.5 26 L30 19.5 L39.5 36 Z" fill={c.white} />
          <path d="M15.5 23.4 L19 17.5 L22.2 22.6 L19.4 21.4 Z" fill={c.soft} />
          <path d="M8.5 36 L19 17.5 L24.5 26" fill="none" stroke={c.soft} strokeWidth={0} />
        </>
      );
    return (
      <>
        <path d="M24 24 C21 17.5 12.5 17.5 12.5 24 C12.5 30.5 21 30.5 24 24 C27 17.5 35.5 17.5 35.5 24 C35.5 30.5 27 30.5 24 24" fill="none" stroke={c.white} strokeWidth={3.6} strokeLinecap="round" />
        <Spark x={37} y={12} r={4} fill={c.gold} />
        <Spark x={11} y={36} r={3} fill={c.soft} />
        <Spark x={12} y={12.5} r={2.4} fill={c.soft} />
      </>
    );
  },
  hotStreak: (c, level) => {
    if (level <= 1) return <FlamePicture c={c} scale={0.74} y={0} />;
    if (level === 2)
      return (
        <>
          <FlamePicture c={c} />
          <Spark x={13} y={17} r={2.6} fill={c.soft} />
          <Spark x={36} y={14} r={2.2} fill={c.soft} />
        </>
      );
    return (
      <>
        <circle cx={24} cy={26} r={15} fill={c.gold} opacity={0.35} />
        <FlamePicture c={c} scale={1.12} y={1.5} />
        <path d="M26.5 13.5 L18 26.5 H23.6 L21.4 36.5 L30.4 22.8 H24.8 Z" fill={c.base} />
        <circle cx={12.5} cy={15} r={1.6} fill={c.gold} />
        <circle cx={36} cy={12} r={1.4} fill={c.white} />
        <circle cx={38} cy={29} r={1.7} fill={c.gold} />
        <circle cx={10} cy={31} r={1.3} fill={c.white} />
      </>
    );
  },
  explorer: (c, level) => {
    if (level <= 1)
      return (
        <>
          <ellipse cx={24} cy={35.5} rx={7.5} ry={2.2} fill={c.dark} opacity={0.35} />
          <path d="M24 10.5 C18.2 10.5 14.5 14.8 14.5 19.5 C14.5 26.5 24 36 24 36 C24 36 33.5 26.5 33.5 19.5 C33.5 14.8 29.8 10.5 24 10.5 Z" fill={c.white} />
          <circle cx={24} cy={19.5} r={4.2} fill={c.base} />
        </>
      );
    if (level === 2)
      return (
        <>
          <circle cx={24} cy={24} r={13} fill={c.white} />
          <circle cx={24} cy={24} r={10.2} fill="none" stroke={c.soft} strokeWidth={1.6} />
          {[[24, 12.6], [35.4, 24], [24, 35.4], [12.6, 24]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={1.1} fill={c.dark} />)}
          <path d="M30.5 17.5 L26.4 26.4 L17.5 30.5 L21.6 21.6 Z" fill={c.base} />
          <path d="M21.6 21.6 L26.4 26.4 L17.5 30.5 Z" fill={c.dark} opacity={0.45} />
          <circle cx={24} cy={24} r={1.7} fill={c.white} />
        </>
      );
    return (
      <>
        <circle cx={24} cy={24} r={12} fill={c.white} />
        <ellipse cx={24} cy={24} rx={5.2} ry={12} fill="none" stroke={c.soft} strokeWidth={1.5} />
        <path d="M12 24 H36 M14 17.5 H34 M14 30.5 H34" stroke={c.soft} strokeWidth={1.5} />
        <path d="M17 19 C19 16 22 17 22.5 20 C23 23 19.5 24 18.5 27 C16.5 25 15.5 21.5 17 19 Z" fill={c.base} opacity={0.85} />
        <path d="M28.5 25 C31 24 33.5 26 32.5 29 C31 31 28.5 30.5 27.8 28.5 Z" fill={c.base} opacity={0.85} />
        <ellipse cx={24} cy={24} rx={17} ry={5.4} transform="rotate(-24 24 24)" fill="none" stroke={c.gold} strokeWidth={2} />
        <circle cx={38.5} cy={17.6} r={2.2} fill={c.gold} />
      </>
    );
  },
  allRounder: (c) => (
    <>
      <path d="M24 24 L24 11.5 A12.5 12.5 0 0 1 34.8 30.25 Z" fill={c.white} />
      <path d="M24 24 L34.8 30.25 A12.5 12.5 0 0 1 13.2 30.25 Z" fill={c.soft} />
      <path d="M24 24 L13.2 30.25 A12.5 12.5 0 0 1 24 11.5 Z" fill={c.dark} />
      <circle cx={24} cy={24} r={4.2} fill={c.white} />
      <circle cx={24} cy={24} r={2} fill={c.base} />
      <Spark x={37} y={12} r={3.4} fill={c.gold} />
    </>
  ),
  topMonth: (c, level) => {
    if (level <= 1) return <Trophy c={c} />;
    if (level === 2)
      return (
        <>
          <Trophy c={c} />
          <Spark x={10.5} y={12} r={3.2} fill={c.white} />
          <Spark x={37.5} y={12} r={3.2} fill={c.white} />
        </>
      );
    return (
      <>
        {Array.from({ length: 9 }, (_, i) => {
          const a = Math.PI + (i / 8) * Math.PI;
          return <path key={i} d={`M${pt(24 + Math.cos(a) * 14)} ${pt(27 + Math.sin(a) * 14)} L${pt(24 + Math.cos(a) * 18.5)} ${pt(27 + Math.sin(a) * 18.5)}`} stroke={c.soft} strokeWidth={2} strokeLinecap="round" />;
        })}
        <path d="M11.5 36 L11.5 18 L18.5 25 L24 13.5 L29.5 25 L36.5 18 L36.5 36 Z" fill={c.white} />
        <rect x={11.5} y={33} width={25} height={4.4} rx={1.4} fill={c.dark} opacity={0.35} />
        <circle cx={11.5} cy={17} r={2.2} fill={c.dark} />
        <circle cx={24} cy={12.6} r={2.4} fill={c.dark} />
        <circle cx={36.5} cy={17} r={2.2} fill={c.dark} />
        <circle cx={24} cy={27} r={3} fill={c.base} />
      </>
    );
  },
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
  // Higher levels get a deeper colour, and the top level a gold rim.
  const deep = !isLocked && level >= 3;
  const top = !isLocked && goals > 1 && level >= goals;
  return (
    <span className={styles.badge} data-size={size} data-locked={isLocked ? "" : undefined} aria-hidden="true">
      <svg viewBox="0 0 48 48" className={styles.hex}>
        <defs>
          <linearGradient id={gradient} x1="8" y1="4" x2="40" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor={c.light} />
            <stop offset={deep ? 0.55 : 1} stopColor={c.base} />
            {deep && <stop offset="1" stopColor={c.dark} />}
          </linearGradient>
        </defs>
        <polygon points="24,5 40.3,14.5 40.3,33.5 24,43 7.7,33.5 7.7,14.5" fill={`url(#${gradient})`} stroke={`url(#${gradient})`} strokeWidth={4} strokeLinejoin="round" />
        <path d="M24 3.2 L41.9 13.6 L24 24.6 L6.1 13.6 Z" fill="#fff" opacity={isLocked ? 0.25 : 0.16} />
        <polygon points="24,5 40.3,14.5 40.3,33.5 24,43 7.7,33.5 7.7,14.5" fill="none" stroke={top ? (id === "topMonth" ? c.white : c.gold) : c.dark} strokeWidth={top ? 1.8 : 1} strokeLinejoin="round" opacity={top ? 1 : isLocked ? 0.35 : 0.5} />
        <g transform="translate(24 24) scale(0.9) translate(-24 -24)">{pictures[id](c, level)}</g>
      </svg>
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
