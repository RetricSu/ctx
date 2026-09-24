import assert from "node:assert/strict";
import test from "node:test";

import {
  clampRect,
  fitWithinMaxWidth,
  matchWindowName,
  parseRectText,
  pickFromList,
} from "./screenshot.js";

test("parseRectText parses a well-formed rect", () => {
  assert.deepEqual(parseRectText("0,0,1200,800"), { x: 0, y: 0, width: 1200, height: 800 });
  assert.deepEqual(parseRectText(" 10 , 20 , 300 , 400 "), { x: 10, y: 20, width: 300, height: 400 });
});

test("parseRectText rejects malformed rects", () => {
  assert.throws(() => parseRectText("1,2,3"), /x,y,width,height/);
  assert.throws(() => parseRectText("1,2,3,4,5"), /x,y,width,height/);
  assert.throws(() => parseRectText("a,b,c,d"), /x,y,width,height/);
  assert.throws(() => parseRectText("-1,0,100,100"), />= 0/);
  assert.throws(() => parseRectText("0,0,0,100"), /> 0/);
  assert.throws(() => parseRectText("0,0,100,-5"), /> 0/);
});

test("clampRect intersects with image bounds", () => {
  assert.deepEqual(clampRect({ x: 10, y: 10, width: 100, height: 100 }, 200, 200), { x: 10, y: 10, width: 100, height: 100 });
  assert.deepEqual(clampRect({ x: 150, y: 150, width: 100, height: 100 }, 200, 200), { x: 150, y: 150, width: 50, height: 50 });
  assert.equal(clampRect({ x: 300, y: 0, width: 100, height: 100 }, 200, 200), null);
  assert.equal(clampRect({ x: 0, y: 0, width: 100, height: 100 }, 0, 0), null);
});

test("fitWithinMaxWidth scales down preserving aspect", () => {
  assert.deepEqual(fitWithinMaxWidth(3024, 1890, 1600), { width: 1600, height: 1000 });
  assert.deepEqual(fitWithinMaxWidth(800, 600, 1600), { width: 800, height: 600 });
  assert.deepEqual(fitWithinMaxWidth(3024, 1890, 0), { width: 3024, height: 1890 });
  assert.deepEqual(fitWithinMaxWidth(100, 1, 1), { width: 1, height: 1 });
});

test("matchWindowName matches case-insensitively and prefers the shortest name", () => {
  const names = ["Safari — Release Notes", "Safari", "Finder"];
  assert.equal(matchWindowName(names, "safari"), "Safari");
  assert.equal(matchWindowName(names, "RELEASE"), "Safari — Release Notes");
  assert.equal(matchWindowName(names, "finder"), "Finder");
});

test("matchWindowName errors list available windows", () => {
  assert.throws(() => matchWindowName(["Safari", "Finder"], "xcode"), /No capturable window matches "xcode".*Safari/s);
  assert.throws(() => matchWindowName(["Safari"], "  "), /app is required/);
});

test("pickFromList falls back to the primary index and validates range", () => {
  const items = ["a", "b", "c"];
  assert.deepEqual(pickFromList(items, null, "display", 1), { item: "b", index: 1 });
  assert.deepEqual(pickFromList(items, 0, "display"), { item: "a", index: 0 });
  assert.throws(() => pickFromList(items, 3, "display"), /out of range \(0-2\).*list/);
  assert.throws(() => pickFromList([], null, "display"), /No display is available/);
});
