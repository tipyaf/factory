# StageStrip

The eight stages of one request, clickable, at the top of the request view.

- Wide and medium layouts: a grid of eight tiles (number, name, status bar, status word). The current stage has `aria-current="step"` and an `accent` border.
- Narrow layout: **chips** variant, one row that scrolls sideways, each chip a dot and the stage name, at least 40px high.
- Built as an ordered list; selecting a stage changes the detail below and the URL.
