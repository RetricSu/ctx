import assert from "node:assert/strict";
import test from "node:test";
import { quoteFontName, TERMINAL_FONT_FAMILY } from "./terminal-font.js";

test("Powerline fonts precede SF Mono so PUA glyphs are not tofu", () => {
  const powerline = TERMINAL_FONT_FAMILY.indexOf('"Meslo LG S for Powerline"');
  const sfMono = TERMINAL_FONT_FAMILY.indexOf("SFMono-Regular");
  const menlo = TERMINAL_FONT_FAMILY.indexOf("Menlo");
  assert.ok(powerline >= 0);
  assert.ok(sfMono > powerline);
  assert.ok(menlo > powerline);
  assert.match(TERMINAL_FONT_FAMILY, /^"Meslo LG S for Powerline"/);
  assert.match(TERMINAL_FONT_FAMILY, /"MesloLGS NF"/);
  assert.match(TERMINAL_FONT_FAMILY, /"Hack Nerd Font Mono"/);
  assert.match(TERMINAL_FONT_FAMILY, /"Symbols Nerd Font Mono"/);
});

test("quoteFontName only quotes families that need it", () => {
  assert.equal(quoteFontName("monospace"), "monospace");
  assert.equal(quoteFontName("SFMono-Regular"), "SFMono-Regular");
  assert.equal(quoteFontName("Meslo LG S for Powerline"), '"Meslo LG S for Powerline"');
});
