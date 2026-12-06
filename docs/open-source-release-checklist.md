# Open-source release checklist

This checklist separates publishing the source repository from publishing a Desktop binary.

## Source repository

Before making the GitHub repository public:

- [x] Choose and add the project license (MIT).
- [x] Add `SECURITY.md` and `CONTRIBUTING.md`.
- [x] Add CI, Dependabot, and production dependency auditing.
- [x] Remove the maintainer's real email and local `/Users/ctx-user` paths from the tracked tree.
- [x] Rewrite reachable Git history to replace the real email with the GitHub noreply address and `/Users/ctx-user` with `/Users/ctx-user`.
- [x] Add third-party notices for production dependencies and embedded OpenCC data.
- [x] Pin downloaded speech model archives with SHA-256 checksums and reject unsafe archive paths/link entries.
- [x] Pin the Hugging Face Whisper model to an exact revision.
- [x] Make `pnpm audit --prod --audit-level=moderate` pass.
- [x] Document Desktop credential reads, private usage endpoints, and local plaintext secret storage.
- [ ] Decide whether usage credentials require per-provider explicit opt-in and encrypted storage before public launch.
- [x] Force-push the rewritten default branch, then ask existing clones to re-clone or reset.
- [x] Enable GitHub Secret Scanning, Push Protection, private vulnerability reporting, and branch protection.

Known development-only audit remainder: `pnpm audit --audit-level=moderate` still reports moderate advisories in `electron-builder`'s `glob`/`minimatch` chain. They are not in the production dependency tree. Do not force major overrides there without packaging tests.

## Desktop binary

Do not publish a Desktop binary until these are resolved and tested from a Finder-launched packaged app:

- macOS microphone usage description and permission request.
- `sherpa-onnx-node` Electron ABI/rebuild verification on supported Node/Electron versions.
- Developer ID signing, notarization, and a release artifact flow.
- OpenCode version policy: bundled known-good binary or a tested version range with user-facing repair guidance.
- Runtime model and voice licenses, including redistribution terms for model archives and reference audio.
- A full third-party notice bundle for Electron/Chromium and packaged native dependencies.
- Network/proxy behavior for model downloads and usage providers.
- Rename or guard `package:mac` so packaging cannot be confused with a destructive local `/Applications` install.
- Replace the unsigned cross-platform artifacts from `.github/workflows/release.yml` with signed/notarized release artifacts before announcing binaries.

## History rewrite record

The prepared rewrite replaced the maintainer's previous Gmail address with the
GitHub noreply address and the previous macOS home directory with
`/Users/ctx-user`. The original values are intentionally not repeated here.

The sanitized task branch was verified against reachable blobs on `master` and
the task branch before the force-push.
