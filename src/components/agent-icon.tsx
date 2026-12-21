import {
  Bot,
  CalendarDays,
  ChartColumn,
  Compass,
  HeartHandshake,
  Handshake,
  Lightbulb,
  Mail,
  Medal,
  Megaphone,
  Newspaper,
  Target,
  type LucideIcon,
} from "lucide-react";
import { ICON_COLORS } from "@/lib/apps";

/**
 * Agents store an emoji (the icon they were given) and a colour name. On screen each emoji
 * is drawn as a line icon on a tinted tile, in keeping with the rest of the hub, rather
 * than as a glossy app icon. An emoji without a match falls back to the robot.
 */
const ICONS: Record<string, LucideIcon> = {
  "🤖": Bot,
  "📣": Megaphone,
  "✉️": Mail,
  "📅": CalendarDays,
  "🎖️": Medal,
  "🤝": Handshake,
  "📰": Newspaper,
  "💡": Lightbulb,
  "🧭": Compass,
  "🙏": HeartHandshake,
  "📊": ChartColumn,
  "🎯": Target,
};

export const agentIcon = (emoji: string | null | undefined): LucideIcon => (emoji && ICONS[emoji]) || Bot;

const SIZES = {
  sm: { box: "size-5 rounded", icon: "size-3" },
  md: { box: "size-10 rounded-lg", icon: "size-5" },
  lg: { box: "size-12 rounded-xl", icon: "size-6" },
} as const;

export function AgentIcon({ emoji, color, size = "md" }: { emoji?: string | null; color?: string | null; size?: keyof typeof SIZES }) {
  const Icon = (emoji && ICONS[emoji]) || Bot;
  const accent = (color && ICON_COLORS[color]?.[0]) || ICON_COLORS.navy[0];
  const s = SIZES[size];
  return (
    <span
      className={`flex shrink-0 items-center justify-center border ${s.box}`}
      style={{ color: accent, background: `color-mix(in srgb, ${accent} 14%, transparent)`, borderColor: `color-mix(in srgb, ${accent} 35%, transparent)` }}
      aria-hidden
    >
      <Icon className={s.icon} strokeWidth={1.75} />
    </span>
  );
}

/** A plain lettered tile in the same style, for things without an icon of their own. */
export function LetterTile({ letter, color }: { letter: string; color: string }) {
  return (
    <span
      className="flex size-10 shrink-0 items-center justify-center rounded-lg border font-display text-base font-semibold"
      style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)`, borderColor: `color-mix(in srgb, ${color} 35%, transparent)` }}
      aria-hidden
    >
      {letter}
    </span>
  );
}

/** Just the line icon for an emoji, for pickers. */
export function AgentGlyph({ emoji }: { emoji: string }) {
  const Icon = (emoji && ICONS[emoji]) || Bot;
  return <Icon className="size-5" strokeWidth={1.75} aria-hidden />;
}
