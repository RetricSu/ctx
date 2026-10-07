import assert from "node:assert/strict";
import test from "node:test";
import { quoteFontName } from "./terminal-font.js";

test("quoteFontName only quotes families that need it", () => {
  assert.equal(quoteFontName("monospace"), "monospace");
  assert.equal(quoteFontName("SFMono-Regular"), "SFMono-Regular");
  assert.equal(quoteFontName("Meslo LG S for Powerline"), '"Meslo LG S for Powerline"');
});
