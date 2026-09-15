/**
 * xterm.js uses the first font that resolves. Private Use Area glyphs
 * (Powerline / Nerd) have a .notdef in SF Mono and Menlo, so listing those
 * families first makes CSS fallback a no-op and agnoster/p10k separators
 * render as tofu. Powerline-capable faces must come first.
 */
const TERMINAL_FONT_NAMES = [
  "Meslo LG S for Powerline",
  "Meslo LG M for Powerline",
  "MesloLGS NF",
  "MesloLGS Nerd Font Mono",
  "Hack Nerd Font Mono",
  "JetBrainsMono Nerd Font Mono",
  "Symbols Nerd Font Mono",
  "SFMono-Regular",
  "Menlo",
  "Consolas",
  "Liberation Mono",
  "monospace",
] as const;

export const TERMINAL_FONT_FAMILY = TERMINAL_FONT_NAMES.map(quoteFontName).join(", ");

export function quoteFontName(name: string): string {
  return name === "monospace" || /^[A-Za-z0-9_-]+$/.test(name) ? name : `"${name}"`;
}
