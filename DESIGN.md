# DESIGN.md — Amazon Daily Sales Dashboard

Single-user internal tool. Calm, high-trust, dense enough to read at a glance. Nothing is loud except the data.

## Direction
Dark only, phone first. Near-black page, slightly lighter cards, 1px borders doing the structural work, one accent, tabular numerals everywhere a number appears. Tokens and shared parts live in `app/ui.js`.

## Typography
- Family: Inter, fallback `system-ui, -apple-system, sans-serif`
- Scale: 12 / 13 / 14 / 16 / 20 / 28 (hero figure 48)
- Weights: 400 / 500 / 600
- Headings: `letter-spacing: -0.02em`
- Labels in sentence case, 13px, secondary color
- All metrics and table numbers: `font-variant-numeric: tabular-nums`

## Color tokens (semantic, never raw hex in components)
| Token | Value |
|---|---|
| `--bg` | `#141413` |
| `--surface` | `#1C1C1B` |
| `--muted` | `#2A2A28` |
| `--border` / `--border-strong` | `#2E2E2C` / `#4A4A47` |
| `--fg` / `--fg-2` | `#F0EFEC` / `#A6A59E` |
| `--accent` / `--accent-2` | `#3987E5` / `#8DB8EA` |
| `--good` | `#3FBF3F` |
| `--warning` | `#FAB219` |
| `--danger` | `#F07F7F` |

Stock stages: green on hand, blue checked in at Amazon, purple shipment created.

Accent is used for: the primary series in charts, selected range, focus ring. Nothing else.
Status colors always ship with a text label. Never meaning by color alone.

## Data viz
- Series 1 (sales): `--accent`. Comparison period: `--fg-muted` at 35% opacity.
- Bars ≤ 28px wide on a phone, 3px rounded top, square at baseline.
- Lines 2px, markers ≥ 8px with 2px surface ring.
- Gridlines 1px solid `--border`, no dashed lines, no second y-axis ever.
- Up to 15 bars: a number on every bar. More: a light scale and a number on the highest bar.
- Charts are read by dragging or with previous and next buttons. No hover-only information.
- Press and hold any number for a plain-language explanation. A single series gets no legend box.

## Phone layout
- Bottom bar with five tabs: Today, Ads, Profit, Stock, Chat. It moves to the top from 900px.
- Touch targets at least 44px. Inputs use 16px text so phones do not zoom in.
- Cards run edge to edge below 900px.

## Spacing
4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48. Card padding 20. Gap between cards 16. Section gap 32.

## Radius
- Controls, chips: 6px
- Cards: 8px
- Nothing larger.

## Shadow
None on cards. Only menus and dialogs: `0 8px 24px rgba(0,0,0,.08)`.

## Motion
150ms ease-out on state change only. Respect `prefers-reduced-motion`.

## Components
Stat tile · Hero figure · Range selector (segmented) · Bar chart · Data table · Status chip (Shipped / Pending / Canceled) · Empty state · Skeleton row · Refresh indicator.

## Banned
Gradients, glassmorphism, heavy shadows, pill-shaped everything, emoji as icons, four identical KPI cards without a hierarchy, rainbow badges, dual-axis charts, decorative icons beside labels.
