# Design foundations

Structure and behaviour follow the Apple Human Interface Guidelines. One dark theme, painted
explicitly: matte black and polar ice, the same brand as the other Namite weather Miners. Tokens
live at the top of `site.css`.

## Type

Cal Sans for text, Geist Mono for labels, figures and code, both self-hosted from `/fonts`.
56 hero (40 on phones), 28 section, 24 place name, 18 lede and card titles, 16 body, 15 secondary,
12 mono labels.

## Spacing

4px base: `4 8 12 16 24 32 48 64 96` and nothing in between. 4-12 inside a control, 12-16
between items in a group, 16 card padding on phones and 24 above, 24-32 between groups, 48-64
between page regions. 16px phone edge margin plus the safe area.

## Colour

| Token | Value | Use |
|---|---|---|
| bg | #141414 | page |
| raised / raised-2 | #1c1c1c / #242424 | try box, inputs, hover |
| line / line-strong | white 8% / 14% | hairlines, outlined controls |
| fg / quiet / faint | #f2f2f2 / #a3a3a3 / #858585 | text; faint is 5:1 on bg |
| ice / ice-ink | #cfeaf6 / #0b1a22 | primary button, selected segment, focus, links |
| low / moderate / high / severe | #9fd8b8 / #f2d36b / #ff9466 / #ff6b6b | grades and gust bars only |

## Targets, radius, motion

44px minimum hit areas (segments 36px tall inside a 44px group). Radius 8 inside controls, 12 for
inputs and tiles, 24 for the try box. No shadows except the pill's own hover. 150ms colour changes,
no scroll animation; reduced motion turns durations and the loading shimmer off.

## Components

Buttons are the namite-kit pill (`kit/pill-button.css`), themed with `--pill-*` in `site.css`,
which loads after it. Window choice is a segmented control, not a dropdown.
