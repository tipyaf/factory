Pricing tables, one file per month: `<yyyy-mm>.yaml`, USD per million tokens per category (`input`, `cache_write_5m`, `cache_write_1h`, `cache_read`, `output`). Filled from the provider's published prices; never guessed. Each file names its source and the day it was read.

The pricing table is also the list `<family>@latest` chooses from (ADR-0063): adding a row can change the model the next command uses.

Not represented: fast mode, US-only inference (`inference_geo: "us"`, 1.1x), batch discounts, server tool fees (web search), and Claude Haiku 5.5 prompts over 100,000 tokens (higher prices per request). A run that uses them is priced below its real cost; the cost Claude Code reports stays next to the computed one.
