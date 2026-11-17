import assert from "node:assert/strict";
import test from "node:test";
import { rendererContentSecurityPolicy } from "./content-security-policy.js";

test("development CSP permits Vite React preamble, style injection, and HMR", () => {
  const policy = rendererContentSecurityPolicy(true);

  assert.match(policy, /script-src 'self' 'unsafe-inline'/);
  assert.match(policy, /style-src 'self' 'unsafe-inline'/);
  assert.match(policy, /ws:\/\/localhost:\*/);
  assert.doesNotMatch(policy, /unsafe-eval/);
});

test("production CSP permits terminal style elements but blocks inline scripts and style attributes", () => {
  const policy = rendererContentSecurityPolicy(false);

  const directives = policy.split("; ");
  assert.ok(directives.includes("style-src 'self'"));
  assert.ok(directives.includes("style-src-elem 'self' 'unsafe-inline'"));
  assert.ok(directives.includes("script-src 'self'"));
  assert.match(policy, /font-src 'self' data:/);
  assert.match(policy, /media-src 'self' blob:/);
  assert.ok(directives.includes("img-src 'self' data: blob: https: http:"));
  assert.doesNotMatch(policy, /unsafe-eval/);
  assert.doesNotMatch(policy, /localhost/);
  assert.doesNotMatch(policy, /127\.0\.0\.1/);
});
