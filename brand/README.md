# deepdive brand

The logo pack (2026-11-20): the source for every logo the platform shows. Vectors in `svg/`, app icons as PNG in
`png/`, `favicon.ico` (the browser-tab icon: a ring in a diamond, 16, 32 and 48 px; added separately, not from the pack), and `apple-touch-icon.png` to match.

- `svg/word/` the wordmark "deepdive"; its "dai" is the mark (the white "a" and the outlined "i" spell AI)
- `svg/mark/` the mark alone ("dai")
- `svg/icon/` the app icon (the mark on a rounded square)

Colours: Trench Violet gradient #4F20F9 → #8C5FF6 (left to right), Abyss ink #110D24, greys #D9D7E3, #A7A4B8, #6E6A85,
#4A4660. Variants: *primary* (gradient, light grounds), *reverse-white-lumen* (white with a violet "ai", dark grounds),
*small-* (thicker strokes for small sizes), single-colour, greys and black.

Where they are used:

| Place | File |
|---|---|
| App top bar (dark in both themes) | `frontend/src/assets/brand/deepdive-wordmark-on-dark.svg` (reverse-white-lumen); the icon alone on narrow screens (`deepdive-mark.svg`) |
| Light / dark pages (verify page, dialogs) | `deepdive-wordmark.svg` (primary) / `deepdive-wordmark-on-dark.svg`, switched by `.dd-on-light` / `.dd-on-dark` |
| Browser tab | `brand/favicon.ico`, copied to `frontend/src/favicon.ico` and the Keycloak theme (`img/favicon.ico`); no SVG icon, so browsers use it |
| Phone home screen | `brand/apple-touch-icon.png` (180 px, the favicon's ring in a diamond, white on the violet gradient), copied to `frontend/src/assets/brand/apple-touch-icon.png` |
| Sign-in pages (Keycloak) | `dev/keycloak/themes/deepdive/login/resources/img/` (wordmark on the dark panel, favicon.ico) |

The app's action colour follows the logo: `--dd-primary` #4F20F9 in light (white text on it 7.2:1, on surfaces 6.9:1),
#A68BFF in dark (6.3:1) — `frontend/src/styles/settings/_tokens.scss`, mirrored in the Keycloak theme and the emails.
