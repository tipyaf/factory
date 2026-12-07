# Button

Buttons name the result of the action; one primary button per region.

- **primary**: the main action of a region (Answer, New request). `accent` fill, `accent-ink` text.
- **secondary**: an alternative answer or a neutral action. `line-strong` border.
- **quiet**: low-weight actions inside lists (Contest, Open spec). Text in `accent`.
- **touch** modifier on the narrow layout: height `touch-target`, 15px text; add **block** for full-width answers.
- Disabled buttons say why nearby; never disable without a reason on screen.

Markup: `<button class="fx-btn fx-btn--primary">Answer</button>`.
