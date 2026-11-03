# Slide Picks — identity system

## Naming

| Use | Write |
| --- | --- |
| Wordmark, conversation, assistant | **Slide** ("Ask Slide") |
| Browser title, metadata, onboarding, share images, sign-in | **Slide Picks** |
| Product sections | Plain labels: Board, Picks, Ask, Bets, You |
| League | A separate chip next to the logo (`NBA`), never part of the logo |

Only call something a pick when the app actually recommends it. While validated recommendations are off,
the Picks page says "No qualifying picks right now" and shows research candidates. Estimates are labelled
as estimates ("est. win"), and backtests as backtests. No "locks", guarantees or accuracy claims.

Tagline (optional, never needed to explain the product): *Know the number before you pick.*

## The mark

A slider set to an estimate. It is the same object that shows estimated win probability on every game card,
so the logo, the data and the motion are one idea. It contains no ball, puck or league object.

- `web/components/Logo.tsx` — `<Mark/>` and `<Logo full? size?/>` for the app (colors come from CSS tokens).
- `web/public/brand/` — files for use outside the app:
  - `slide-wordmark-{dark,light,mono}.svg` — mark + "slide", outlined (no font needed)
  - `slide-picks-lockup-{dark,light}.svg` — mark + "slide picks", outlined
  - `slide-mark{,-light,-mono}.svg` — mark only; the mono file uses `currentColor`
  - `slide-app-icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` — app icons
  - `social-avatar-400.png` — profile picture
- `web/app/icon.svg` (favicon), `web/app/apple-icon.png` (home screen), `web/app/opengraph-image.png` (link previews).

The app icon tilts the slider upward 24°. At 16 px it reads as a bar and a knob.

**Clear space:** keep at least the knob's diameter clear on every side of the mark or lockup.
**Minimum sizes:** mark 16 px wide (favicon only), wordmark 72 px wide, full lockup 120 px wide.
**Lockup choice:** "slide" alone in the app header and small spaces; "slide picks" where someone needs to learn
what this is (sign-in, invitations, share images, store listings).

## Color

Each color means one thing. A selected item is shown inverted in ink, never in a semantic color.

| Role | Dark | Light | Means |
| --- | --- | --- | --- |
| Page | `#0B0D12` | `#F5F6F8` | background |
| Surface | `#151922` | `#FFFFFF` | cards, slip |
| Ink | `#F2F3F5` | `#0E1116` | text and the book's offered prices |
| Slide blue (fill) | `#4C8DFF` | `#2862F0` | brand, and everything the model estimates |
| Slide blue (text) | `#7AA8FF` | `#1F5FE0` | model numbers set as text |
| Amber | `#F5B83D` | `#8A5300` text | positive estimated edge at the shown price |
| Green | `#3CCB7F` | `#157A45` | settled win only |
| Red | `#FF7088` | `#C22F4A` | settled loss and errors only |

Tokens live in `web/app/globals.css` (`--accent`, `--edge`, `--win`, `--loss`, …). The app follows the system
light/dark setting; `data-theme="light|dark"` on `<html>` overrides it. Dark is the reference look.

## Type and numbers

Archivo only. Wordmark and headings use the wide axis (112–125%, weight 750–800, slight negative tracking);
UI text is normal width. Every number uses tabular figures so columns line up. Odds are American with an
explicit sign; probabilities are percentages to one decimal; estimates sit next to the word "est." or under a
"Model" label, book prices next to the book's name.

## Components

Pill buttons and chips (primary = Slide blue; secondary = outlined), 14 px card radius, hairline borders,
tables inside a surface card with small uppercase headers, numeric columns right-aligned. Bet results are
pills: Pending (neutral), Won (green), Lost (red). Motion is limited to the slider knob settling into place
and is off under `prefers-reduced-motion`.
