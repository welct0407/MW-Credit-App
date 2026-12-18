# PWA branding

| Environment | Theme | Primary accent |
| --- | --- | --- |
| DEV | Light and dark, following the system | #e8710a |
| PROD | Light and dark, following the system | #d81b60 |

From R225 (Released 18 December 2026) the colours are role tokens in `apps/pwa/src/tokens.css`; dark follows the system setting and increased contrast is supported. A partner's saved theme colour (R224) is derived into light and dark tints, and the environment accent above applies when none is saved. From R225 batch B3 (Released) the header and tab bar are neutral and translucent (opaque under increased contrast); the tint marks only the selected tab, buttons, links and icons. The environment colour stays in the browser `theme-color`, the manifest and a DEV tag beside the title (PROD shows no tag). The primary button uses the tint fill (dark text on DEV orange, white on PROD pink).

Current styling is owned by apps/pwa/src/style.css. Live assets are selected in apps/pwa/src/live-main.tsx: loan-manager-logo-dev-orange.png for DEV and loan-manager-logo-prod-pink.png for PROD. The synthetic preview keeps its separate presentation selector.

Environment branding never selects a database, API identity or credential. Deploy the correct environment build; do not treat a color preview as production proof. Review only affected screens/icons when changing branding. No AppSheet theme audit or editor step.
