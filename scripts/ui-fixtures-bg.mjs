#!/usr/bin/env node
import { ensureFixturesServer } from "./ui-fixtures-lib.mjs";

try {
  const server = await ensureFixturesServer();
  console.log(`${server.origin}/fixtures.html`);
  console.log(`pid ${server.pid ?? "unknown"}`);
  if (server.reused) {
    console.log("already running");
  } else if (server.pid) {
    console.log(`When finished, kill ${server.pid} to stop the server.`);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
