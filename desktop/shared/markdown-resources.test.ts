import assert from "node:assert/strict";
import test from "node:test";
import { markdownDestination } from "./markdown-resources.js";

test("Markdown destinations allow files, web links and raster image data", () => {
  assert.equal(markdownDestination("docs/sales-copy-and-faq.md")?.kind, "local");
  assert.equal(markdownDestination("/Users/Example/Application Support/contact.png")?.kind, "local");
  assert.equal(markdownDestination("file:///tmp/contact%20card.png")?.kind, "local");
  assert.equal(markdownDestination("https://example.com/image.png")?.kind, "external");
  assert.equal(markdownDestination("mailto:hello@example.com")?.kind, "external");
  assert.equal(markdownDestination("data:image/png;base64,aGVsbG8=")?.kind, "image-data");
});

test("Markdown destinations reject executable protocols, remote file hosts and obfuscated URLs", () => {
  for (const value of ["javascript:alert(1)", "vbscript:run()", "data:text/html;base64,aGVsbG8=", "data:image/svg+xml;base64,aGVsbG8=", "//example.com/x", "file://server/share/x", "https://user:pass@example.com/x", "java\nscript:alert(1)", "\\\\server\\share", "#heading", ""]) {
    assert.equal(markdownDestination(value), null, value);
  }
});
