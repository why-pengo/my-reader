# Design

Decided in the design review, why-pengo/my-reader#7 (2026-12-07), from the iPad mockup
(https://claude.ai/artifact/9wyC3k5Dg2opDLkQt7PGPX). These values are the spec for
my-reader#8–#11; change them here first.

## Type

- Reading text and titles: **OpenDyslexic** (regular, bold, italic), bundled as local
  `woff2` files. UI chrome (bars, sheet, meta lines): `system-ui`.
- In the reader: `h1` 1.45em bold, line height 1.3; `h2` 1.1em bold in the accent colour;
  figure captions 0.72em in the muted colour.

## Palettes

Four dark palettes, **Charcoal** the default. Each is a set of CSS custom properties.

| Token | Charcoal | Black | Slate | Warm |
| --- | --- | --- | --- | --- |
| `--color-bg` | `#1b1b1d` | `#000000` | `#1d222a` | `#24201b` |
| `--color-fg` | `#e4e0d8` | `#cfcfcf` | `#d9dee7` | `#eadfca` |
| `--color-muted` | `#a29d94` | `#8f8f8f` | `#9aa3b2` | `#b3a68f` |
| `--color-accent` | `#e0a458` | `#7fb2ff` | `#88c0d0` | `#d9a066` |
| `--color-bar` (bars, sheet, cards) | `#242427` | `#111111` | `#252b35` | `#2d2822` |
| `--color-line` (borders, tracks) | `#3a3a3e` | `#2b2b2b` | `#3a4250` | `#463e34` |
| `--color-control` (button fill) | `#34343a` | `#262626` | `#323a47` | `#3d362d` |

`--color-on-accent` is the palette's `--color-bg`; `--color-warn` is `#f0a08a` in every palette.

## Reading settings

| Setting | Default | Min | Max | Step | Unit |
| --- | --- | --- | --- | --- | --- |
| Text size | 22 | 16 | 34 | 1 | px |
| Line height | 1.7 | 1.3 | 2.4 | 0.05 | — |
| Letter spacing | 0.02 | 0 | 0.15 | 0.01 | em |
| Word spacing | 0.1 | 0 | 0.5 | 0.02 | em |
| Column width | 100 | 40 | 100 | 5 | % of the page width |

## Reader

- **Top bar**, 64px, `--color-bar` with a 1px `--color-line` bottom border: back to the library,
  the document title (muted, ellipsis), a `PDF` link (PDF documents only), a `Contents` button and
  an `Aa` button.
- **Bottom bar**, 56px: `Chapter N of M`, a 4px progress track with the accent fill, and the
  percentage read. M is the number of contents entries that start at a heading, and N the
  position of the current one: the last entry whose heading is at or before the current
  paragraph. A document with no such entries counts headings at its top heading level instead. Percentage = `round(100 × current index ÷ last index)`, with
  zero-based indexes; a document with one block shows 100%.
- **Tapping the page** hides both bars; tapping again shows them. An open sheet keeps them shown.
- **Contents sheet** (`Contents`): a bottom sheet like the settings sheet, headed `Contents`,
  with one button per entry that starts at a heading (level 2 indented 24px) and a `Done`
  button. The current entry is in the accent colour with `aria-current="true"`. Choosing an
  entry closes the sheet, scrolls its heading to the top under the bar and saves progress
  there; `Done` closes it without moving. The PDF view uses the same sheet (#48).
- **Settings sheet** (`Aa`): a bottom sheet, 20px top corners, with the five settings as sliders
  (label, slider, value with unit) and one button per palette; the current palette has a 2px
  accent ring. A `Done` button closes it.
- **Column**: centred, `max-width` = column width (a share of the page width, so 100% fills it), padding 96px top, 40px sides, 120px bottom.
- **Figures**: on a white backing with an 8px radius, shown with
  `filter: invert(1) hue-rotate(180deg)`. Always, in v1: no toggle.
- Every control is at least 44 × 44px.

## Library

- **List layout**, page padding 40px. Header: `Library` in OpenDyslexic 30px bold, and an
  `Add PDF or Markdown` button (48px tall, accent fill, `--color-on-accent` text) accepting
  `.pdf` and `.md`.
- **One row per document**, 12px apart: `--color-bar` fill, 1px `--color-line` border, 14px radius,
  20px padding. In it: a 56 × 72px badge (`PDF` or `MD`), the title (OpenDyslexic 19px bold,
  linking to the reader), a 14px muted meta line, a progress track with its label
  (`Unread`, `Reading · 42%`, `Finished`), and a 44px delete button labelled `Delete <title>`.
- **Converting**: the meta line ends `converting…` and there is no progress track.
- **Failed**: `Conversion failed: <error>.` in `--color-warn`, then an `Open the PDF view` link.

## PDF view

Same bars and tap behaviour as the reader. The top bar's `PDF` link becomes `Text` (back to
the reader; hidden when the conversion failed); the bottom bar shows
`Page N of M`, the track and the percentage. The top bar has a `Contents` button before
`Aa`; it opens the same contents sheet, listing only the entries that have a page. Choosing
one closes the sheet, scrolls its page to the top under the bar and saves progress there;
the last listed entry at or before the current page is the current one, in the accent
colour with `aria-current="true"`. Pages are drawn on `--color-bg` with
`filter: invert(1) hue-rotate(180deg)`.
