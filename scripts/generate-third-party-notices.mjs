#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const raw = execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const grouped = JSON.parse(raw);
const licenses = Object.keys(grouped).sort((a, b) => a.localeCompare(b));

const lines = [
  "# Third-party notices",
  "",
  "This file summarizes the licenses reported by `pnpm licenses list --prod` for the",
  "production dependency tree. Each package remains governed by its own license and",
  "copyright notices; consult the installed package for full text.",
  "",
  "Regenerate after changing production dependencies:",
  "",
  "```bash",
  "node scripts/generate-third-party-notices.mjs",
  "```",
  "",
  "The packaged Desktop application also bundles Electron and Chromium components.",
  "Their license texts are included by Electron/electron-builder in the packaged app",
  "and are not enumerated as pnpm production dependencies here.",
  "",
];

for (const license of licenses) {
  lines.push(`## ${license}`, "");
  const packages = [...grouped[license]].sort((a, b) => a.name.localeCompare(b.name));
  for (const pkg of packages) {
    const versions = Array.isArray(pkg.versions) ? pkg.versions.join(", ") : "";
    lines.push(`- \`${pkg.name}\`${versions ? ` (${versions})` : ""}`);
  }
  lines.push("");
}

lines.push(
  "## Embedded data",
  "",
  "- OpenCC `TSCharacters` traditional-to-simplified data (Apache-2.0), embedded in `desktop/main/speech-text.ts`. Source: https://github.com/BYVoid/OpenCC",
  "",
);

writeFileSync("THIRD_PARTY_NOTICES.md", `${lines.join("\n")}\n`);
console.log(`Wrote THIRD_PARTY_NOTICES.md for ${licenses.length} license groups.`);
