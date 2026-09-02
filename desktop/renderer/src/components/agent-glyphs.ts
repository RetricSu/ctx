import { Check, Hammer, Search, Sparkles } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";

/** Agent icons are stored as names; map them to glyphs with a neutral fallback. */
const AGENT_GLYPHS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  hammer: Hammer,
  search: Search,
  check: Check,
};

export function agentGlyph(icon: string | undefined): LucideIcon {
  return (icon ? AGENT_GLYPHS[icon] : undefined) ?? Sparkles;
}

/** Soft tinted tile: the Agent's color at low alpha instead of a solid block with a letter. */
export function agentTileStyle(color: string): CSSProperties {
  return { background: `color-mix(in srgb, ${color} 14%, transparent)`, color };
}
