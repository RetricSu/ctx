import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseEnvironmentDump, resolveRuntimeBinary, runtimeProcessEnvironment, withAgentRuntimeEnv } from "./runtime-binary.js";

test("discovers user-local OpenCode, Pi, and NVM Codex with a Finder-style PATH", async () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "ctx-runtime-home-"));
  const openCodePath = executable(homeDir, ".opencode/bin/opencode");
  const piPath = executable(homeDir, ".pi/bin/pi");
  executable(homeDir, ".nvm/versions/node/v20.19.0/bin/codex");
  const codexPath = executable(homeDir, ".nvm/versions/node/v24.8.0/bin/codex");
  const options = {
    homeDir,
    env: { HOME: homeDir, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  };

  const openCode = await resolveRuntimeBinary("opencode", options);
  const pi = await resolveRuntimeBinary("pi", options);
  const codex = await resolveRuntimeBinary("codex", options);

  assert.equal(openCode.binaryPath, openCodePath);
  assert.equal(pi.binaryPath, piPath);
  assert.equal(codex.binaryPath, codexPath);
  assert.ok(codex.env.PATH?.split(path.delimiter).includes(path.dirname(codexPath)));
});

test("prepends an explicitly selected binary directory for env shebang dependencies", async () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "ctx-runtime-explicit-"));
  const binaryPath = executable(homeDir, "custom/bin/codex");
  const env = await runtimeProcessEnvironment(binaryPath, {
    homeDir,
    env: { HOME: homeDir, PATH: "/usr/bin:/bin" },
  });

  assert.equal(env.PATH?.split(path.delimiter)[0], path.dirname(binaryPath));
});

test("fills runtime secrets from the login shell when Finder-launched env is missing them", async () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "ctx-runtime-login-env-"));
  const env = await runtimeProcessEnvironment(undefined, {
    homeDir,
    env: { HOME: homeDir, PATH: "/usr/bin:/bin" },
    loginEnv: { TOKENAPI_API_KEY: "from-shell", PATH: "/opt/homebrew/bin:/Users/me/.cargo/bin" },
  });

  assert.equal(env.TOKENAPI_API_KEY, "from-shell");
  assert.equal(env.PATH?.split(path.delimiter)[0], "/usr/bin");
  assert.ok(env.PATH?.split(path.delimiter).includes("/opt/homebrew/bin"));
  assert.ok(env.PATH?.split(path.delimiter).includes("/Users/me/.cargo/bin"));
});

test("keeps cargo and pnpm user bins on a Finder-style PATH", async () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "ctx-runtime-tool-bins-"));
  const env = await runtimeProcessEnvironment(undefined, {
    homeDir,
    env: { HOME: homeDir, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
  });
  const directories = env.PATH?.split(path.delimiter) ?? [];
  assert.ok(directories.includes(path.join(homeDir, ".cargo", "bin")));
  assert.ok(directories.includes(path.join(homeDir, "Library", "pnpm")));
});

test("marks Agent runtime env so long-running scripts can refuse", () => {
  const env = withAgentRuntimeEnv({ PATH: "/usr/bin" });
  assert.equal(env.CTX_DESKTOP_AGENT, "1");
  assert.equal(env.PATH, "/usr/bin");
});

test("parses NUL-separated env dumps from env -0", () => {
  const env = parseEnvironmentDump("TOKENAPI_API_KEY=from-shell\0PATH=/opt/homebrew/bin\0");
  assert.equal(env.TOKENAPI_API_KEY, "from-shell");
  assert.equal(env.PATH, "/opt/homebrew/bin");
});

test("parses newline-separated env dumps when env -0 is unavailable", () => {
  const env = parseEnvironmentDump("TOKENAPI_API_KEY=from-shell\nPATH=/usr/bin\n");
  assert.equal(env.TOKENAPI_API_KEY, "from-shell");
  assert.equal(env.PATH, "/usr/bin");
});

test("reports a clear error when a runtime is absent from every supported location", async () => {
  const homeDir = mkdtempSync(path.join(os.tmpdir(), "ctx-runtime-missing-"));
  await assert.rejects(
    () => resolveRuntimeBinary("missing-runtime", {
      homeDir,
      env: { HOME: homeDir, PATH: "" },
    }),
    /missing-runtime was not found in the app runtime search path/,
  );
});

function executable(homeDir: string, relativePath: string): string {
  const filePath = path.join(homeDir, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, "#!/bin/sh\nexit 0\n");
  chmodSync(filePath, 0o755);
  return filePath;
}
