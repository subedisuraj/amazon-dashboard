# DESIGN.md — Amazon Daily Sales Dashboard

Single-user internal tool. Calm, high-trust, dense enough to read at a glance. Nothing is loud except the data.

## Direction
Default neutral direction: off-white page, white cards, 1px borders doing the structural work, one accent, tabular numerals everywhere a number appears.

## Typography
- Family: Inter, fallback `system-ui, -apple-system, sans-serif`
- Scale: 12 / 14 / 16 / 20 / 24 / 32 (hero figure 40)
- Weights: 400 / 500 / 600
- Headings: `letter-spacing: -0.02em`
- Uppercase eyebrow labels: 12px, 500, `letter-spacing: 0.04em`
- All metrics and table numbers: `font-variant-numeric: tabular-nums`

## Color tokens (semantic, never raw hex in components)
| Token | Light | Dark |
|---|---|---|
| `--bg` | `#FAFAF9` | `#141413` |
| `--surface` | `#FFFFFF` | `#1C1C1B` |
| `--surface-muted` | `#F4F4F2` | `#232322` |
| `--border` | `#E6E5E1` | `#2E2E2C` |
| `--border-strong` | `#CFCEC8` | `#444442` |
| `--fg` | `#18181B` | `#F0EFEC` |
| `--fg-secondary` | `#6B6B70` | `#A6A59E` |
| `--fg-muted` | `#9A9AA0` | `#75756F` |
| `--accent` | `#2A78D6` | `#3987E5` |
| `--accent-soft` | `#E4EFFB` | `#1B2D45` |
| `--good` | `#0CA30C` | `#0CA30C` |
| `--warning` | `#B97800` | `#FAB219` |
| `--danger` | `#D03B3B` | `#E66767` |

Accent is used for: the primary series in charts, selected range, focus ring. Nothing else.
Status colors always ship with a text label. Never meaning by color alone.

## Data viz
- Series 1 (sales): `--accent`. Comparison period: `--fg-muted` at 35% opacity.
- Bars ≤ 24px wide, 4px rounded top, square at baseline, 2px surface gap.
- Lines 2px, markers ≥ 8px with 2px surface ring.
- Gridlines 1px solid `--border`, no dashed lines, no second y-axis ever.
- Compact axis ticks ($0 / $250 / $500). Label only the extreme and the endpoint.
- Hover tooltip on every chart. A single series gets no legend box.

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
