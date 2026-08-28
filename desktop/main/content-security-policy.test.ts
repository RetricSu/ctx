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

test("production CSP keeps inline styles and development servers blocked", () => {
  const policy = rendererContentSecurityPolicy(false);

  assert.match(policy, /style-src 'self'/);
  assert.match(policy, /script-src 'self'/);
  assert.match(policy, /font-src 'self' data:/);
  assert.match(policy, /media-src 'self' blob:/);
  assert.match(policy, /img-src 'self' data: blob:/);
  assert.doesNotMatch(policy, /unsafe-inline/);
  assert.doesNotMatch(policy, /localhost/);
  assert.doesNotMatch(policy, /127\.0\.0\.1/);
});
