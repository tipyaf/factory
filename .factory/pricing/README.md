Pricing tables, one file per month: `<yyyy-mm>.yaml`, USD per million tokens per category (`input`, `cache_write_5m`, `cache_write_1h`, `cache_read`, `output`). Filled from the provider's published prices; never guessed. Each file names its source and the day it was read.

The pricing table is also the list `<family>@latest` chooses from (ADR-0063): adding a row can change the model the next command uses.

To see whether the table is behind the official page, run `node scripts/pricing-check.ts` at the repository root. It exits 0 when up to date, 1 when a difference is left (`NEW`, `PRICE`, `ABSENT`, `RETIRED`), 2 when the usage, the page or a table is refused. `--write` puts the new rows and prices in the table of the current month; review its diff before committing. `ABSENT` and `RETIRED` are for a person to decide. `--page <file>` reads a saved copy of the page instead of fetching it. For each new model it also says whether the pinned Claude Code knows it (`PROBE` lines; `FX_CLAUDE_BIN` names another binary).

The workflow `.github/workflows/pricing-check.yml` runs it with `--write` each day and pushes the branch `automation/pricing-table` when the table changed; its pull request is opened from outside GitHub Actions and reviewed before the merge. A red run means the page or a table was refused, or an `ABSENT` or `RETIRED` model is left.

Not represented: fast mode, US-only inference (`inference_geo: "us"`, 1.1x), batch discounts, server tool fees (web search), and Claude Haiku 5.5 prompts over 100,000 tokens (higher prices per request). A run that uses them is priced below its real cost; the cost Claude Code reports stays next to the computed one.
