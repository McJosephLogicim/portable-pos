"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Anchor, Award, Compass, Crosshair, Crown, Diamond, Flame, Footprints, Gem, Globe, Infinity as InfinityIcon, Map, Medal,
  Mountain, Repeat, Rocket, Shuffle, Sparkles, Sprout, Star, Store, Target, Trophy, Zap, type LucideIcon,
} from "lucide-react";
import { achievements, type AchievementId } from "@/lib/achievements";
import { buzz } from "./ui";
import styles from "./badge.module.css";

/** One icon per level, so a badge visibly grows up as it levels. */
const glyphs: Record<AchievementId, LucideIcon[]> = {
  shifts: [Sprout, Footprints, Store, Award, Star],
  quotas: [Target, Crosshair, Gem, Diamond],
  steady: [Repeat, Anchor, Mountain, InfinityIcon],
  hotStreak: [Flame, Sparkles, Zap],
  explorer: [Compass, Map, Globe],
  allRounder: [Shuffle],
  topMonth: [Trophy, Medal, Crown],
};

export function badgeGlyph(id: AchievementId, level: number) {
  const list = glyphs[id];
  return list[Math.min(Math.max(level, 1), list.length) - 1];
}

export function badgeName(id: AchievementId, level: number) {
  const def = achievements.find((a) => a.id === id)!;
  return def.names[Math.min(Math.max(level, 1), def.names.length) - 1];
}

/** A badge as just its icon. Locked ones are an outline. */
export function BadgeMark({ id, level, size = "large", tone = "light", locked = !level }: {
  id: AchievementId;
  level: number;
  /** Not earned yet: greyed out. */
  locked?: boolean;
  size?: "large" | "small" | "tiny";
  tone?: "light" | "dark";
}) {
  const Icon = badgeGlyph(id, level || 1);
  const goals = glyphs[id].length;
  const px = size === "large" ? 24 : size === "small" ? 17 : 12;
  return (
    <span className={styles.badge} data-size={size} data-tone={tone} aria-hidden="true">
      <span className={styles.medal} data-locked={locked ? "" : undefined}>
        <Icon size={px} strokeWidth={1.8} />
      </span>
      {size === "large" && goals > 1 && (
        <span className={styles.ticks}>
          {Array.from({ length: goals }, (_, i) => <span key={i} data-on={i < level && !locked ? "" : undefined} />)}
        </span>
      )}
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
