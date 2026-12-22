# PWA branding

| Environment | Theme | Primary accent |
| --- | --- | --- |
| DEV | Light and dark, following the system | #e8710a |
| PROD | Light and dark, following the system | #d81b60 |

From R225 (Released 18 December 2026) the colours are role tokens in `apps/pwa/src/tokens.css`; dark follows the system setting and increased contrast is supported. A partner's saved theme colour (R224) is derived into light and dark tints, and the environment accent above applies when none is saved. From R225 batch B3 (Released) the header and tab bar are neutral and translucent (opaque under increased contrast); the tint marks only the selected tab, buttons, links and icons. From R232 the installed app's title bar (the `theme-color` meta, set in `usePwa.ts` and kept in step by `applyThemeColour` in `theme-colour.ts`) shows the saved theme colour (from R236 also when the app starts offline), and the environment colour above when none is saved or nobody is signed in; the manifest `theme_color` and `offline.html` keep the environment colour, so the title bar can show it briefly at launch and on the offline page. The Review count uses the tint fill. The live app has no DEV tag; the synthetic preview keeps one. The primary button uses the tint fill (dark text on DEV orange, white on PROD pink).

Current styling is owned by apps/pwa/src/style.css. Live assets are selected in apps/pwa/src/live-main.tsx: loan-manager-logo-dev-orange.png for DEV and loan-manager-logo-prod-pink.png for PROD (raspberry since R232; the name is kept for the promotion tooling). The synthetic preview keeps its separate presentation selector.

Logo and icons (R232): the liquid-glass "M&W สินเชื่อ" logo, orange for DEV and raspberry for PROD. `scripts/generate-app-icons.mjs` makes all eight files from the two 1254 px sources (kept on Drive, not in Git): `icon-192.png` and `icon-512.png` in `apps/pwa/pwa/icons/` (DEV) and `icons-prod/` (PROD), transparent with the logo at 96 % (the glass body solid, alpha 255); `apple-touch-icon.png`, 180 px and opaque (iOS and iPadOS fill transparency with black), the logo at 107 % so the iOS corner mask cuts inside the glass, on the logo's base colour; and the two in-app logos, 192 px palette PNGs under 100 KB. There is no maskable icon. Notifications show `icon-192.png`. Installed apps keep their old icon until refreshed: iPhone and iPad need the Home Screen app removed and added again; Chrome and Edge on Windows and macOS refresh it on a later launch, or on reinstall.

Environment branding never selects a database, API identity or credential. Deploy the correct environment build; do not treat a color preview as production proof. Review only affected screens/icons when changing branding. No AppSheet theme audit or editor step.
