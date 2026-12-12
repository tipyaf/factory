# How the Claude Code CLI picks its prompt cache TTL

Analyses for REQ-021 (prompt cache TTL per agent). Evidence-based; every item
below carries its source. Investigated 2026-12-12 against the CLI version
installed on this machine.

## Question

How does the installed `claude` CLI choose between the 5-minute and the
1-hour prompt cache, and can a caller set it per run (flag, environment
variable, setting)?

## Evidence

### 1. CLI version and help

- `claude --version` → `2.1.307 (Claude Code)`.
- `claude --help` lists no cache-TTL flag. The closest cache-related flag is
  `--exclude-dynamic-system-prompt-sections` ("Improves cross-user
  prompt-cache reuse"), which changes cache *hit rate*, not the TTL. There is
  no `--cache-ttl`-style option. (Source: `claude --help` output, see
  Appendix.)

### 2. Official documentation

**Prompt caching page** — <https://code.claude.com/docs/en/prompt-caching>,
sections "Cache lifetime" and "Choose the TTL yourself":

- "The API offers two: a five-minute TTL, and a one-hour TTL that keeps the
  cache warm through longer breaks but charges a higher rate for cache
  writes."
- Two request buckets: **main conversation** (interactive turns, `-p` runs,
  SDK turns, inline helpers) and **everything else** (subagents, workflows,
  forks, compaction, titles).
- Defaults: "Claude Code requests the one-hour TTL only on a Claude
  subscription within your plan's included usage." Main conversation: one
  hour on subscription-within-plan, five minutes on "usage credits past your
  plan's limit, API key, or cloud provider". Everything else: five minutes
  in both cases (except server-controlled helper requests).
- Once a subscription user draws on usage credits, "Claude Code drops the
  main conversation to the five-minute TTL […] To keep the one-hour TTL
  there, choose the TTL yourself."
- Caller controls (each takes `5m` or `1h`; other values ignored):
  - main conversation: the `promptCacheTtl` setting, or the
    `CLAUDE_CODE_PROMPT_CACHE_TTL` environment variable;
  - everything else: the `subagentPromptCacheTtl` setting, or the
    `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL` environment variable.
  - "Both settings and both environment variables require Claude Code
    v2.1.242 or later."
- Precedence, first match wins:
  1. `FORCE_PROMPT_CACHING_5M=1` (forces five minutes for both buckets),
  2. the bucket's environment variable,
  3. the bucket's setting,
  4. a subagent's `cacheTtl` in its `experimental` frontmatter (v2.1.248+;
     `1h` ignored while a subscription uses usage credits),
  5. `ENABLE_PROMPT_CACHING_1H=1` (requests one hour for both buckets),
  6. the bucket default.
- Verification tip: `claude -p "hello" --output-format json` reports
  `usage.cache_creation.ephemeral_1h_input_tokens` /
  `ephemeral_5m_input_tokens`.

**Environment variables reference** — <https://code.claude.com/docs/en/env-vars>:

- `FORCE_PROMPT_CACHING_5M`: "Set to `1` to force the 5-minute prompt cache
  TTL even when 1-hour TTL would otherwise apply. Overrides
  `CLAUDE_CODE_PROMPT_CACHE_TTL`, `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`,
  `ENABLE_PROMPT_CACHING_1H`, and the `promptCacheTtl` and
  `subagentPromptCacheTtl` settings."
- `ENABLE_PROMPT_CACHING_1H`: "Set to `1` to request a 1-hour prompt cache
  TTL instead of the default 5 minutes. Intended for API key, Amazon
  Bedrock, Google Cloud's Agent Platform, Microsoft Foundry, and Claude
  Platform on AWS users. For subscription users within included usage,
  Claude Code requests the 1-hour TTL automatically on the main
  conversation. Subscription users drawing on usage credits can set it to
  keep the 1-hour TTL."
- `CLAUDE_CODE_PROMPT_CACHE_TTL` / `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`:
  "Set `5m` or `1h`, the only values Claude Code accepts […] Requires Claude
  Code v2.1.242 or later."
- `DISABLE_PROMPT_CACHING` (+ `_HAIKU`, `_SONNET`, `_OPUS`, `_FABLE`): turn
  caching off entirely (a different lever, not a TTL choice).
- `ENABLE_PROMPT_CACHING_1H_BEDROCK`: "Deprecated. Use
  `ENABLE_PROMPT_CACHING_1H` instead."

### 3. Installed CLI binary (v2.1.307)

The install is a compiled native binary, not a JS file: `which claude` →
`/Users/yannickb/.local/bin/claude`, `readlink` →
`/Users/yannickb/.local/share/claude/versions/2.1.307` (Mach-O arm64,
274 MB). `strings`/`grep -o` on it finds (short excerpts):

- Env-var names present: `FORCE_PROMPT_CACHING_5M`,
  `ENABLE_PROMPT_CACHING_1H`, `ENABLE_PROMPT_CACHING_1H_BEDROCK`,
  `DISABLE_PROMPT_CACHING`, `DISABLE_PROMPT_CACHING_HAIKU`,
  `DISABLE_PROMPT_CACHING_OPUS`, `DISABLE_PROMPT_CACHING_SONNET`,
  `DISABLE_PROMPT_CACHING_FABLE`, `CLAUDE_CODE_PROMPT_CACHE_TTL`,
  `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`,
  `CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL`.
- Decision logic (minified):
  `if(a.FORCE_PROMPT_CACHING_5M)return{ttl:"5m",reason:"force_5m_env"}` …
  `if(a.ENABLE_PROMPT_CACHING_1H||Re()==="bedrock"&&a.ENABLE_PROMPT_CACHING_1H_BEDROCK)return{ttl:"1h",reason:"enable_1h_env"}`
  … and `return{ttl:n,reason:"agent_frontmatter"}` for a frontmatter
  `cacheTtl`. A subscriber path returns `{ttl:"1h",reason:"subscriber"}`,
  with a `"5m",reason:"live_5m_cache"` branch nearby.
- Settings schema text: `"5m" or "1h". Unset = automatic (5 minutes unless
  ENABLE_PROMPT_CACHING_1H=1). The CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL
  environment variable takes precedence.` and, for the main-conversation
  setting, "The CLAUDE_CODE_PROMPT_CACHE_TTL environment variable takes
  precedence."
- API beta header for the 1-hour cache:
  `v("extended_cache_ttl","extended-cache-ttl-2025-04-11")`.
- Usage accounting keys: `cache_creation:{ephemeral_5m_input_tokens,…,
  ephemeral_1h_input_tokens,…}`.
- A prompt string embedded in the binary states the billing rule plainly:
  "Claude subscriber sessions get a 1-hour TTL (dropping to 5 minutes during
  usage overage), while API-key, Bedrock, and Vertex sessions default to 5
  minutes."

This matches the documented precedence and defaults.

### 4. What the REQ-021 story assumes

`origin/claude/w2-specs-81fb42:.factory/requests/REQ-021/stories/S-3.md`
(read via `git show`; file exists on the branch) says:

- "Claude Code requests the 1-hour TTL automatically for a subscription
  login."
- "The Claude Code documentation (environment variables) names
  `FORCE_PROMPT_CACHING_5M` ('force the 5-minute prompt cache TTL even when
  1-hour TTL would otherwise apply') and `ENABLE_PROMPT_CACHING_1H`
  ('request a 1-hour prompt cache TTL'); both appear in the pinned 2.1.307."
- Engine plan: add `FORCE_PROMPT_CACHING_5M=1` for `cache_ttl: 5m` and
  `ENABLE_PROMPT_CACHING_1H=1` for `1h` to the agent's environment.
- Out of scope: "`CLAUDE_CODE_PROMPT_CACHE_TTL` and the TTL of sub-agent
  requests: the agents start no sub-agent."

Verification of the story's claims against the evidence above:

- Both env vars exist in the pinned 2.1.307 binary — **confirmed**
  (evidence 3).
- The quoted descriptions match the env-vars docs wording — **confirmed**
  (evidence 2).
- "1-hour TTL automatically for a subscription login" — **confirmed with a
  caveat**: it applies only *within the plan's included usage*; past the
  plan limit (usage credits) the main conversation drops to 5 minutes unless
  a TTL is chosen explicitly (evidence 2).

## What a caller can control per run

- **Flag:** none. `claude --help` has no cache-TTL flag.
- **Environment variables (per run, at launch):**
  - `FORCE_PROMPT_CACHING_5M=1` — force 5 minutes for both buckets (highest
    precedence).
  - `ENABLE_PROMPT_CACHING_1H=1` — request 1 hour for both buckets.
  - `CLAUDE_CODE_PROMPT_CACHE_TTL=5m|1h` — main conversation only.
  - `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL=5m|1h` — subagent/other bucket.
  - Any value other than `5m`/`1h` is ignored by the CLI.
- **Settings (not per run, but per scope):** `promptCacheTtl` and
  `subagentPromptCacheTtl` keys in settings files; env vars can also be set
  through a settings file's `env` block, which applies every run.
- **Subagent frontmatter:** `cacheTtl` in a subagent definition's
  `experimental` field (v2.1.248+).

So yes: a caller can set the TTL per run, via environment variables alone
(the factory's chosen lever), or via settings for a standing choice.

## Questions (mismatches with the REQ-021 story assumption)

1. **Overage caveat not in the story.** The story says the 1-hour TTL is
   automatic "for a subscription login", but the docs and the binary both
   tie it to subscription *within included usage*: once usage credits are
   drawn on, the main conversation drops to 5 minutes unless a TTL is set
   explicitly. The story's plan (explicit `FORCE_PROMPT_CACHING_5M=1` /
   `ENABLE_PROMPT_CACHING_1H=1`) is in fact immune to this — an explicit
   `ENABLE_PROMPT_CACHING_1H=1` keeps 1 hour through overage — but the
   story's premise sentence should not be read as unconditional.
2. **`CLAUDE_CODE_PROMPT_CACHE_TTL` vs the story's variable choice.** The
   story puts `CLAUDE_CODE_PROMPT_CACHE_TTL` out of scope, yet the docs rank
   it above `ENABLE_PROMPT_CACHING_1H` (precedence 2 vs 5) and it is the
   per-bucket control meant for exactly this choice. For the factory's
   top-level agents (main conversation, no subagents) both levers produce
   the same result: `FORCE_PROMPT_CACHING_5M=1` for `5m`,
   `ENABLE_PROMPT_CACHING_1H=1` for `1h`. One behavioural difference:
   `ENABLE_PROMPT_CACHING_1H=1` applies to *both* buckets, so if an agent
   ever starts a subagent it would also get 1h there, while
   `CLAUDE_CODE_PROMPT_CACHE_TTL=1h` would not. Worth a conscious decision,
   not necessarily a change.
3. **Version floor.** `CLAUDE_CODE_PROMPT_CACHE_TTL` and
   `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL` require v2.1.242+; the pinned
   2.1.307 satisfies it. `FORCE_PROMPT_CACHING_5M` /
   `ENABLE_PROMPT_CACHING_1H` carry no version note in the docs.
4. **`ENABLE_PROMPT_CACHING_1H_BEDROCK` is deprecated** in favour of
   `ENABLE_PROMPT_CACHING_1H`; the binary still reads it (as a Bedrock-only
   fallback). Not relevant unless the factory routes through Bedrock.
5. Undocumented in the env-vars reference: the binary also contains
   `CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL` (only `"5m"` is honoured, applied
   to message-level requests). No factory impact noted.

## Appendix — commands run and key output

| Command | Key output |
| --- | --- |
| `claude --version` | `2.1.307 (Claude Code)` |
| `claude --help` | No cache-TTL flag; `--exclude-dynamic-system-prompt-sections` only cache mention |
| `which claude` | `/Users/yannickb/.local/bin/claude` |
| `readlink $(which claude)` | `/Users/yannickb/.local/share/claude/versions/2.1.307` |
| `file …/versions/2.1.307` | `Mach-O 64-bit executable arm64` (274 MB) |
| `strings …2.1.307 \| grep -oE 'CLAUDE_CODE[A-Z_]*CACHE[A-Z_]*\|…CACHING[A-Z_]*'` | the env-var name list above |
| `strings … \| grep -oE '.{0,100}(FORCE_PROMPT_CACHING\|ENABLE_PROMPT_CACHING).{0,100}'` | decision-logic excerpts and settings text quoted in evidence 3 |
| `strings … \| grep -oE '.{0,80}(extended-cache-ttl\|ttl:"1h"\|ttl:"5m"\|cacheTtl\|CACHE_TTL).{0,80}'` | `extended-cache-ttl-2025-04-11` beta header; `{ttl:"1h",reason:"subscriber"}`; usage keys |
| `git fetch origin claude/w2-specs-81fb42` + `git ls-tree -r … --name-only \| grep REQ-021` | S-3.md exists on the branch |
| `git show origin/claude/w2-specs-81fb42:.factory/requests/REQ-021/stories/S-3.md` | story text quoted in evidence 4 |
| web fetch `https://code.claude.com/docs/en/prompt-caching` | "Cache lifetime", "Choose the TTL yourself" sections quoted in evidence 2 |
| web fetch `https://code.claude.com/docs/en/env-vars` | variable rows quoted in evidence 2 |
