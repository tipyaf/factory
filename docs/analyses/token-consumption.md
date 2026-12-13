# Token consumption study

- Data as of `8f9010b` (`main`, 2026-12-13). Sources: `.factory/state/runs.jsonl` (399 records, 383 with tokens, 121.21 USD notional; last record 2026-12-12T23:33Z), the raw run logs under `.factory/state/raw/` of the main checkout (370 files, read only), the Claude Code transcripts under `~/.claude/projects/-Users-yannickb-Dev-factory/` (42 sessions, aggregated by script, none dumped), and a handful of `claude -p` probes (section 3, cost under 0.2 USD).
- Builds on, does not redo: [run-costs.md](run-costs.md), [cache-ttl-trial.md](cache-ttl-trial.md), [claude-cli-cache-ttl.md](claude-cli-cache-ttl.md), [reviewer-trial.md](reviewer-trial.md), [prompts-baseline.md](prompts-baseline.md).
- Prices: `.factory/pricing/2026-12.yaml` (Opus 5.5: input 4, write 5 m 5, write 1 h 8, read 0.2, output 20 USD/M; Sonnet 5.5: 2 / 2.5 / 4 / 0.1 / 10). Costs are notional (subscription). "Tokens" below means cache write + cache read + output, the volume that moves the plan meter. Anthropic does not publish how the Pro windows weigh token kinds, so the "% of plan" figures are shares of this study's own totals, not of the Pro quota.
- Rule followed: figures come from the scripts in the [appendix](#appendix-method); estimates are labelled as estimates.

## 1. Where the tokens go

| Consumer | Turns | cache read | cache write | output | Notional USD (Opus/Sonnet prices) |
|---|---|---|---|---|---|
| Story loop (383 runs) | 3 656 | 102.0 M | 9.5 M | 2.1 M | **121.21** (recorded) |
| Orchestration sessions (42 sessions, 7 000 assistant turns) | 7 000 | 1 285.7 M | 30.4 M | 5.3 M | **about 590** (computed, see below) |

Orchestration split (computed from `message.usage`): 6 483 turns on Opus 5.5 (read 1 226 M, write 28.1 M, output 5.08 M), 477 on Sonnet 5.5, 3 on Haiku. Notional cost at the price table, writes taken at the 1-hour price (the table's upper figure; at the 5-minute price the total is about 505): Opus read 245 + write 225 + output 102, Sonnet about 17. **The orchestration sessions carry about 92 % of the token volume and about 83 % of the notional cost of the whole factory; the story loop is the smaller consumer.** This reverses the focus of the earlier analyses, which only see `runs.jsonl`. Both draw on the same Pro windows.

Caveat: the transcripts include this machine's sessions for the factory folder only, from the first session to today; the story-loop records span 2026-12-07 to 2026-12-12. The ratio is therefore indicative, not exact.

## 2. Story loop

### 2.1 Cost by agent, step, model, effort (recomputed, 383 priced runs)

| Agent / step / model / effort | Runs | USD | Turns per run | Write per run | Read per run | Output per run |
|---|---|---|---|---|---|---|
| test-author red, Opus medium | 99 | 35.63 | 9.5 | 24.5 k | 231 k | 5.9 k |
| reviewer review, Opus high | 26 | 24.55 | 22.1 | 50.0 k | 1 017 k | 17.0 k |
| verifier verify, Opus high | 61 | 16.65 | 6.3 | 20.0 k | 171 k | 3.9 k |
| developer green, Sonnet medium | 86 | 13.09 | 8.5 | 24.0 k | 190 k | 3.7 k |
| test-author review_red, Opus medium | 38 | 10.81 | 9.0 | 19.3 k | 196 k | 4.6 k |
| reviewer review, Opus medium (trial) | 12 | 5.57 | 12.2 | 30.6 k | 419 k | 6.8 k |
| test-author red, Opus (effort not recorded, early runs) | 13 | 4.93 | 10.1 | 27.3 k | 237 k | 5.7 k |
| developer review_fixed, Sonnet medium | 29 | 4.02 | 7.4 | 22.0 k | 195 k | 3.1 k |
| developer green, Opus (early runs) | 8 | 2.91 | 11.8 | 25.5 k | 296 k | 5.0 k |
| verifier diagnose, Opus high | 5 | 1.94 | 11.0 | 27.9 k | 331 k | 4.9 k |
| test-author arbitrate, Opus medium | 6 | 1.11 | 7.2 | 13.6 k | 138 k | 2.4 k |

Totals: 9.53 M cache write, 102.05 M cache read, 2.08 M output. Attempt 1 is 109.37 USD, attempt 2 is 11.61, attempt 3 is 0.23: **retries are 9.8 % of the cost**; the 25 non-success runs cost 3.39 USD (2.8 %). Retries are not where the money goes.

### 2.2 What drives the volume: a fixed 20 k-token prefix on every run

- Every run is a fresh `claude -p` session. The first assistant turn of the 370 raw logs has a context of **20.6 k tokens median** (362 logs with a first turn; min 17.7 k, max 27.8 k). The median run writes 20 to 25 k tokens to the cache and then re-reads about 24 k per turn (`cache_read` / `turns` in the table above is 19 to 46 k). Prompt and playbook text is small: playbooks are 1.5 to 3.1 KB each (`packages/kernel/playbooks/*.md`, 16.8 KB with the prompt templates, about 4 k tokens at most, about 0.7 k for one run). The prefix is therefore **not** the playbook.
- The `init` event of a raw log (run `20261213T114459487Z`) shows what the CLI loads although the kernel passes `--strict-mcp-config --setting-sources project` ([claude-code.ts:77-79](../../packages/kernel/src/engine/claude-code.ts)): **23 tools** (Task, CronCreate, CronDelete, CronList, DesignSync, EnterWorktree, ExitWorktree, ListAgents, Monitor, NotebookEdit, PushNotification, RemoteTrigger, ReportFindings, ScheduleWakeup, SendMessage, Skill, TaskStop, ToolSearch, WebSearch …), **17 skills, 53 slash commands, 6 subagent types, 4 plugins**.
- What the agents use, over all 370 raw logs: Bash 2 539 calls, Read 303, Write 229, Edit 190. **No other tool is ever called** (Glob and Grep are never called either; agents run `grep`, `cat`, `sed` through Bash). 19 of the 23 loaded tools are dead weight on every run.
- Agents do not re-read files: 2 repeated `Read` of the same path in 370 runs. 845 of 2 539 Bash calls start with `cd` (harmless, small outputs).

### 2.3 Probe: what a restricted tool list saves

`claude -p` from a scratch folder (outside the repo, no CLAUDE.md), `--strict-mcp-config --setting-sources project` as the kernel passes them, prompt "reply ok", first-turn context (cache write + cache read):

| Flags added | Sonnet 5.5, tokens | Notes |
|---|---|---|
| none (kernel's current flags) | 28 863 | cost 0.1155 USD for one trivial call |
| `--disable-slash-commands` | 29 130 | no effect (within noise) |
| `--tools=Bash,Read,Write,Edit` | **6 065** | −22.8 k, −79 % |
| `--tools=… --disable-slash-commands` | 6 061 | same |

With Haiku: default flags 54 865, with only `--strict-mcp-config` 48 304, with `--setting-sources project` added 29 689, with `--tools=Bash,Read,Write,Edit` added 6 884. (The `--tools` list takes a variadic value: write `--tools=…` or put the prompt on stdin, as the kernel does, otherwise the flag swallows the prompt.)

The kernel's real runs start at 20.6 k, not 28.9 k, so the saving there is smaller than the probe's 22.8 k. **Estimate used below: 14 k tokens per run (conservative) to 22 k (probe).** Nothing was run through `fx`; the figure should be confirmed on one lot (as the cache-TTL trial did) before it is relied on.

## 3. Orchestration sessions

- Baseline context of a session: first assistant turn **84 to 105 k tokens** (every one of the 42 sessions). The probes above measure only 55 k headless in a scratch folder (default flags), so the desktop's own tools (`mcp__ccd_*`), deferred-tool name lists, skills list, agent list and MCP instructions are the rest; they cannot all be removed.
- **Baseline times turns is 633 M of the 1 286 M cache-read tokens: 49 % of all orchestration reading is the fixed prefix** being re-read each turn.
- Growth: context reaches 300 to 366 k tokens in the long sessions. The two largest sessions (1 112 and 1 229 turns) alone read 247 M and 217 M tokens, 36 % of the total; their average context is about 200 k tokens per turn. Average context across all sessions: 1 286 M / 7 000 = 184 k.
- Tool results are not the cause: the total of all tool results is 4.7 M characters, about 1.3 M tokens (1 % of the cache-read volume); only 12 results exceed 20 k characters (about 91 k tokens in total: two `create_from_type` artifact results of 50 k and 25 k characters, one WebFetch, a `sed` of a review file, two `cat`). **The cost is context × turns, not output size.**
- Turn mix over 7 000 turns: Bash 2 554 (the main loop), `update_plan` 256, `wrap_up` 166, SendMessage 88, ToolSearch 69, `start_session` 35, `get_status` 24, Monitor 22, WebSearch 19, get_usage 17, `AskUserQuestion` 22, Read 7, Agent 2. Polling is not large (Monitor 22, `get_usage` 17, `list_events` 11); the plan/wrap-up calls the app requires are 6 % of turns.
- Subagents: 2 uses in all sessions; the heavy reading is done in-session on Opus.

## 4. Ranked recommendations

Percentages are shares of the figures in section 1; they are estimates unless marked "measured".

| # | Change | Where | Estimated saving | Risk | Needs |
|---|---|---|---|---|---|
| 1 | Restrict the agent's tool list: `--tools=Bash,Read,Write,Edit` (add Glob, Grep if wanted, they cost little) | `buildInvocation` args, [claude-code.ts:66-82](../../packages/kernel/src/engine/claude-code.ts); the same function builds all five agents | Story loop: 14 k to 22 k tokens off the 20.6 k prefix of each run, 383 runs: **36.5 to 51 M tokens of 113.7 M (32 to 45 %)**, **31.6 to 43.7 USD of 121.2 (26 to 36 %)** notional. Probe measured −22.8 k per first turn. | Low: Bash, Read, Write, Edit are the only tools called in 370 logs. A future agent that needs WebSearch or Task would need it named. | Kernel change: spec + loop run (small story; amend the engine spec/ADR-0063's invocation line). Confirm on a real lot with `runs.jsonl` first-turn context. |
| 2 | Per-project plugins and MCP off for the orchestration sessions | Project `.claude/settings.json` (`enabledPlugins` false for design, engineering, vercel, huggingface-skills, playwright, rea, etc.) and the user-level MCP servers (Slamflow, n8n, computer-use, Chrome, Hugging Face, Vercel) disabled for this folder; app connector toggles for the session | Measured headless: −6.5 k for MCP (`--strict-mcp-config`), −18.6 k more for plugins, skills and user settings: up to **−25 k of the 84 to 105 k baseline**. 7 000 turns × 20 to 25 k = 140 to 175 M tokens, **11 to 14 % of orchestration cache reads, 8 to 10 % of all notional cost (about 45 to 60 USD)** | Low: the factory uses none of these servers. Some desktop tools (`mcp__ccd_*`, artifacts) must stay. | **The user's approval** (settings change); no kernel change |
| 3 | Shorter orchestration sessions: hand off or `/compact` at about 150 k tokens of context, start lot children fresh with a note | Practice, `orchestrator-handoff.md`, notes folder | The two longest sessions average 200 k of context for 1 100 to 1 200 turns; capping at 150 k removes about a quarter of their 464 M reads: **about 100 M tokens, 8 % of orchestration reads, 5 to 6 % of notional cost** | Low to medium: loss of detail at hand-off; notes mitigate | Practice; no spec |
| 4 | Run the orchestrator on Sonnet for routine turns (monitoring, merge checks, status) and keep Opus for decisions | Session model setting | Orchestration is 95 % Opus; Sonnet is half price per token. If half of the turns move: **about 20 % of orchestration cost (about 110 USD notional)**. Not measured: quality unknown. | Medium (wrong decisions on routine turns) | **The user's decision**; trial on one lot |
| 5 | Test author on Sonnet 5.5 (or medium effort already used) for `red` and `review_red` | `.factory/project.yaml` `agents.test-author` | Red + review_red + arbitrate Opus runs cost about 52.5 USD (43 % of the loop); Sonnet price is half: **up to 26 USD (21 % of the loop) if turns stay equal**; after recommendation 1 less (about 18) | Medium: test quality, mutation score; the developer already runs on Sonnet | Settings change (agents are in `project.yaml`, ADR-0063); trial of one lot and compare mutation score, findings |
| 6 | Reviewer: keep Opus high only where `business_logic` files change, medium or Sonnet elsewhere | `story_loop.review`, `project.yaml` | Reviewer is 30.1 USD (25 % of the loop; 26 high runs average 1.0 M reads and 22 turns, 12 medium trial runs average 0.4 M and 12 turns). Medium costs 0.46 against 0.94 USD per run: about 12 USD saved over the 38 runs, **10 % of the loop**. | The trial shows 0 high findings against 7, and a miss on S-6 ([reviewer-trial.md](reviewer-trial.md)): do not apply blindly | Spec + ADR-0017 amendment; finish the 10-story trial first |
| 7 | Verifier (specs gate) effort high → medium | `project.yaml` | Verify + diagnose 18.6 USD (15 %); medium was not measured. Assume −30 %: **about 5.6 USD (4.6 %)** | Medium: gate is the contract check | Trial |
| 8 | Keep the 5-minute cache trial (REQ-022) but expect less: after recommendation 1 the cache write is about a third of today's | already running | Upper bound 19.46 USD (20 %) in [run-costs.md](run-costs.md) shrinks to about 8 USD once the prefix is gone | Low | none |
| 9 | Prompt and playbook text | `packages/kernel/playbooks/` | Under 1 k tokens per run (about 3 % of the prefix): **not worth a change** | – | – |
| 10 | Retries and fix rounds | `story_loop.max_green_runs` | Retries are 9.8 % of the cost, errors 2.8 %; the W1 review already capped greens at 2. **No action.** | – | – |

Combined effect of the low-risk items 1, 2 and 3 (no change of model or review depth): about 31 to 44 USD of the story loop plus about 70 to 100 USD of orchestration, **about 100 to 140 of the 711 notional USD, 14 to 20 %** of the total; items 4 to 7 would bring it to 30 % or more but change the quality settings and need trials.

The recommendations do not add up cleanly: 1 and 5 overlap (Sonnet halves a prefix that item 1 shrinks), 2 and 3 overlap (a smaller baseline lowers the value of shorter sessions).

## 5. Limits

- The Pro plan's window weighting is not public; USD figures are notional and reflect price ratios, not plan units. Opus tokens may count more than Sonnet tokens against the window; if so, items 4 and 5 are worth more than shown.
- The probes ran in a scratch folder, not the kernel's worktree; the kernel's own prefix (20.6 k) is lower than the probe's default (28.9 k), so the probe's saving (22.8 k) is an upper bound for item 1; 14 k is the conservative bound used. Item 1's real value is read from the first `cache_creation + cache_read` of the next lot.
- Orchestration figures include this study's own session; the transcripts do not say which turns belong to which lot, so per-lot orchestration cost is not available.
- Item 2's headless measurements (55 k default) do not reproduce the desktop's 84 to 105 k; the 25 k saving is the part measured outside the desktop's own tools.

## Appendix: method

All scripts were run from the repository root (story loop) or from `~/.claude/projects/-Users-yannickb-Dev-factory` (orchestration); none is committed.

1. Story loop cost table: read `runs.jsonl`, keep records with a `models` entry, group by `agent|step|model|effort`, sum `cost_computed`, `tokens.cache_write_1h + cache_write_5m`, `cache_read`, `output`, `turns`; per-run values are sums over n. Attempts: sum `cost_computed` by `attempt`.
2. Savings estimate for item 1: for each run, `D × write_price + D × (turns − 1) × read_price`, D = 14 000 or 10 000 tokens (capped at the run's own cache writes), by model price; D = 14 000 gives 43.68 USD (36.0 %) and 51.0 M tokens, D = 10 000 gives 31.60 USD (26.1 %) and 36.5 M tokens. Item 1 quotes 14 k to 22 k as the token range and the 10 k to 14 k computation as the cost range (a deliberately lower bound than the probe).
3. Raw logs (`.factory/state/raw/*.jsonl` of the main checkout): `type: system, subtype: init` for the tool, skill, plugin and agent counts; every `tool_use` counted by name; first assistant turn `input + cache_creation + cache_read` for the prefix; repeated `Read` of one `file_path` within a run.
4. Probes: `echo "reply ok" | claude -p --output-format json --model <m> --strict-mcp-config --setting-sources project [flags]`, usage read from `usage.cache_creation_input_tokens + cache_read_input_tokens`. Five Sonnet calls and four Haiku calls, total under 0.4 USD.
5. Transcripts: for every `assistant` line, `message.usage` (`input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`) and `message.model`; first non-zero context per file as the baseline; `tool_use` names counted; `tool_result` sizes joined to their `tool_use` by id, in characters, divided by 3.5 for a token estimate.
