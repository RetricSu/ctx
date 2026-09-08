# CTX (Clever Tinker Fox) — Electron icon assets

Source mark: peeking fox + thin divider + **CTX** (scheme 1), no outer border.

The macOS app icon source (`icon.png`) is the transparent mark so the Dock
sizes the actual logo more like neighboring app icons. The renderer uses the
same transparent mark on light surfaces.

## Files

| File | Use |
|------|-----|
| `icon.png` | 1024x1024 transparent mark. electron-builder Mac icon |
| `icon.ico` | Windows app + installer |
| `icon-transparent.png` | White removed (tray / overlays) |
| `png/icon-{size}.png` | Sizes 16-1024 (rounded) |
| `tray/tray-{size}.png` (+ `@2x`) | System tray / menubar mark assets |
| `linux/{size}x{size}.png` | Linux icon theme layout (rounded) |

`desktop/resources/tray.png` is the runtime tray source: a white-background
square mark for contrast on macOS menu bars (loaded in `desktop/main/index.ts`).

## electron-builder sketch

```json
{
  "appId": "app.ctx.desktop",
  "productName": "CTX",
  "directories": { "buildResources": "build" },
  "mac": { "icon": "build/icon.png" },
  "win": { "icon": "build/icon.ico" },
  "linux": { "icon": "build/linux" }
}
```

Copy this folder into your repo as `build/` (or merge files).

macOS `.icns`: electron-builder generates it from `icon.png` on a Mac build; or use `iconutil` from an `.iconset`.

## Notes

- Tray on macOS: consider a pure-black Template image (`TrayTemplate.png` / `@2x`) for auto light/dark.
- Splash / About can use `icon.png` or the transparent master.
