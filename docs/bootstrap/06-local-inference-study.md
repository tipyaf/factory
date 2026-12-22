# 06 — Local inference study: vLLM, Ollama and MLX servers, per-task local models

- Date: 2026-12-15. Status: study, nothing adopted, nothing installed or downloaded for it.
- Need: UN-20 ([04](04-user-needs.md)). Proposal: P-33.
- Reads with: [ADR-0004](../decisions/ADR-0004-multi-provider-runner.md), [ADR-0027](../decisions/ADR-0027-confidentiality-levels.md), [ADR-0063](../decisions/ADR-0063-model-and-effort-per-agent.md), [ADR-0065](../decisions/ADR-0065-anthropic-through-subscription.md), [ADR-0071](../decisions/ADR-0071-factory-box-linux-sandbox.md) (merged on 2026-12-15, PR #131 and #132), [design 02](../design/02-agents.md) (tiers), [design 11](../design/11-integration-providers.md), [design 12](../design/12-configuration.md).
- Owner question (2026-12-15): is vLLM better than Ollama to run local agents, "to use the full capacity of the machine"; which configuration on this machine, with the most capable model that fits; can local models be assigned to chosen tasks; everything configurable.

## 1. Answer in one page

1. **Do not adopt vLLM now. Keep Ollama as the default local engine, behind an engine-neutral seam.** On this Mac, vLLM's own macOS build is CPU-only and experimental; the Apple-GPU route is the separate `vllm-metal` plugin, now under the vLLM project but young; inside the Lima box vLLM cannot reach the GPU at all. The real limit here is **18 GB of memory shared with the box**, not the engine: a faster server does not make a bigger model fit.
2. **The owner's premise needs two corrections.** (a) vLLM is a *serving* engine; it does not fine-tune. It serves LoRA adapters trained elsewhere. (b) Its extra configuration (batch size, KV pool, speculative decoding) pays off with several concurrent requests; the factory's local tasks are few and small. On 18 GB the KV pool it reserves competes with the box and macOS.
3. **Most capable models that fit, with headroom:** a 9B to 12B model at 4-bit (about 6 to 8 GB of weights) for text work, a 4B-class model for the cheapest tasks, a 0.6B embedding model. Models of 14 GB and up (gpt-oss 20B, Gemma 4 26B, Qwen3.8 27B, Qwen4 35B-A3B) do not fit once the box runs.
4. **Per-task local models: yes, as a new `tasks:` routing block** (section 6). Local models do **mechanical helper tasks** (summaries, triage, commit messages, embeddings). Everything that judges, writes tests or code, reviews, verifies or decides a gate **stays on Claude** (ADR-0063, ADR-0065, and the Local-Agent trial of 2026-12-14).
5. **What would make vLLM the right engine:** a Linux machine with an NVIDIA GPU (24 GB or more) or a Mac with 64 GB or more, several concurrent local requests, or a factory-trained LoRA adapter to serve. Triggers are in section 7.

## 2. This machine (measured read-only, 2026-12-15)

| Item | Value | Source |
|---|---|---|
| Model | MacBook Pro `Mac15,6`, Apple M3 Pro | `system_profiler SPHardwareDataType` |
| CPU | 12 cores (6 performance + 6 efficiency) | `sysctl hw.ncpu`, `system_profiler` |
| GPU | 18 cores, Metal 4 | `system_profiler SPDisplaysDataType` |
| Memory | 18 GB unified (19 327 352 832 bytes) | `sysctl hw.memsize` |
| Memory bandwidth | 150 GB/s (M3 Pro; 200 GB/s on M1/M2 Pro) | [MacRumors, 2023-10-31](https://macrumors.com/2023/10/31/apple-m3-pro-less-memory-bandwidth); Apple's page was not retrievable, so the figure is third-party |
| OS | macOS 27.2.1 | `sw_vers` |
| Disk | 926 GB volume, about 48 GB available | `df -h /` |
| Free memory at measurement | 36 % (`memory_pressure`) | one sample, not a baseline |
| GPU wired limit | `iogpu.wired_limit_mb = 0` (system default) | `sysctl`; community sources say the default is about 75 % of RAM, so about 13.5 GB; the exact figure is not published and must be read with MLX `device_info()["max_recommended_working_set_size"]` |
| Already installed | Ollama 0.40.19 (`/usr/local/bin/ollama`), LM Studio app | filesystem |
| Already on disk | `~/.ollama` 22 GB (gemma3, gpt-oss 20b and 20b-cloud, llama3.1 8b, mistral, others); LM Studio `Qwen3.5-9B-MLX-4bit` 5.6 GB | filesystem |
| Not installed | vLLM, vllm-metal, mlx-lm, llama.cpp server | `which` |

**The memory budget is the whole problem.** The box study (ADR-0071 and `docs/analyses/factory-box-spike.md`; measurements in the handoff `box-spike-measurements`) recommends a VM of 6 CPU and 10 GB for three parallel builds (4 CPU and 8 GB is the recipe default; three builds used about 5 GB at peak). Add macOS, Claude desktop and the builds' host side:

| Use | GB |
|---|---|
| Box VM (recipe default 8, spike recommendation 10) | 8 to 10 |
| macOS, Claude desktop, editor (assumption; measure before relying) | 4 to 5 |
| Left for a local model: weights + KV cache + engine | **about 0 to 5** |

A resident 7 GB model next to a 10 GB box does not fit without swapping. Consequences, used in the recommendations below:
- one local text model at a time, concurrency 1, **loaded on demand and unloaded after use** (`keep_alive` of a few minutes);
- a **memory guard**: the kernel refuses to load a local model when free memory is below a configured floor, and the task falls back to Claude;
- the box may be sized 8 GB while local inference is on.

The prior trial (Local-Agent on "Qwen4 35B-A3B", stopped by the owner on 2026-12-14) cannot be reproduced locally on this machine: the smallest Ollama build of that model is 36 to 37 GB. How that trial was served is not in the notes read for this study; to confirm with the owner (open question Q8).

## 3. vLLM on this Mac

### 3.1 Core vLLM on macOS (CPU backend)
Source: [vLLM CPU installation page](https://docs.vllm.ai/en/latest/getting_started/installation/cpu/) (developer preview, dated 2026-11-17, read 2026-12-15).
- "Experimental support for macOS with Apple Silicon"; must be built from source; **no pre-built wheels** for Apple silicon.
- On macOS the CPU implementation supports **FP32 and FP16 only**. A 9B model in FP16 is about 18 GB: it does not fit this machine at all. The quantisation methods listed for the CPU backend (AWQ, GPTQ, INT8 W8A8) are listed for x86, s390x and Power, not Apple silicon; GGUF is not mentioned.
- The page points to `vllm-metal` for the Apple GPU. Core vLLM's hardware matrix has no Apple GPU, Metal or Vulkan column ([features page](https://docs.vllm.ai/en/latest/features/), 2026-10-30).
- **Verdict: unusable here.**

### 3.2 vllm-metal (the Apple-GPU route)
Sources: [vLLM blog, 2026-09-22](https://vllm.ai/blog/2026-09-22-vllm-metal-v0-28-0); [installation docs](https://docs.vllm.ai/projects/vllm-metal/en/latest/installation/); [Docker blog, 2026-02-26](https://www.docker.com/blog/docker-model-runner-vllm-metal-macos/).
- A vLLM hardware plugin that runs on **MLX and Metal**, hosted at `github.com/vllm-project/vllm-metal`. v0.28.0 (2026-09-22) is called its first official release; it follows vLLM's version numbers (0.29.0 is on Homebrew).
- Needs Apple silicon and **macOS 15 or later**; Python 3.12 by default; installed with Homebrew or an install script (`pip install vllm-metal` is documented as unsupported).
- Reuses vLLM's V1 scheduler (**continuous batching**), paged KV cache with a Metal kernel, prefix caching, OpenAI-compatible server with tool-call parsing and structured outputs, LoRA adapters, speculative decoding (Gemma 4 MTP, draft models, n-gram). Models are MLX 4-bit builds from `mlx-community`; v0.28.0 adds GGUF checkpoints.
- Honest maturity signals from the same sources: hybrid-model prefix caching, vision models, embeddings and speech are "experimental"; the PyTorch MPS path is experimental; KV offload to SSD is a "next" item. The serving memory budget `--gpu-memory-utilization` **defaults to 0.92**: on an 18 GB Mac shared with a VM it must be set low (for example 0.3) or it starves the rest of the machine.
- **It runs natively on the host.** Docker states containers have no Metal passthrough.
- **Benchmarks, as published (none on this chip, none against Ollama):**
  - Docker, Llama 3.2 1B, "Apple Silicon" unspecified: llama.cpp is about 1.2 to 1.3 times faster than vllm-metal (333 vs 252 tok/s at 128 tokens; 339 vs 280 at 2048). The post says it compares engine plus quantisation.
  - vLLM blog, Qwen3.6-35B-A3B 4-bit, 8 batched requests of about 6 000 prompt tokens, hardware not stated: batch wall time vllm-metal 3.6 to 3.9 s, llama.cpp 5.3 s, mlx_lm 4.5 to 11 s.
  - vLLM blog, SiliconBench on an **M5 Pro 64 GB**: vllm-metal has the lowest time-to-first-token at concurrency 2 and 4 on 27B and 35B models (numbers only in charts).
  - These are vendor posts on bigger machines with models that do not fit our 18 GB. They show the gain appears at **concurrency 2 and above**; at concurrency 1 llama.cpp or Ollama is as fast or faster.

### 3.3 vLLM inside the Lima box
- The box uses Lima `vmType: vz` (ADR-0071, `box/lima/factory.yaml`). Apple's virtualization framework gives a Linux guest **no GPU**. vLLM in the VM would run its CPU backend on up to 6 cores of Linux arm64 and compete with the builds for the same cores. Not useful.
- Lima's `krunkit` vm type does expose the Apple GPU to a Linux guest through Vulkan (Venus), but it is **experimental**, needs Lima 2.0 and macOS 14, and the documented use is llama.cpp ([Lima docs, modified 2026-11-10](https://lima-vm.io/docs/config/vmtype/krunkit/)). Red Hat reports near-native llama.cpp speed through an API-remoting variant, in preview, one container at a time, "not multi-tenant safe" ([Red Hat, 2025-09-18](https://developers.redhat.com/articles/2025/09/18/reach-native-speed-macos-llamacpp-container-inference)). **vLLM has no Vulkan backend** in its documented hardware list. Changing the box to krunkit to chase this would also change the box's security model (ADR-0071 wall 1); not recommended.
- Implication: **the model server lives on the Mac host, not in the box**; the box reaches it through a narrow, host-owned path (section 6.4).

## 4. Engines compared for this machine

| | Ollama 0.40.x | vllm-metal 0.28/0.29 | LM Studio (headless `lms`/llmster) | mlx-lm server |
|---|---|---|---|---|
| Apple GPU path | MLX engine on Apple silicon since 0.19 (preview 2026-03-30); not stated whether it is the default for every model | MLX + Metal | llama.cpp and MLX engines | MLX |
| Concurrent requests | "serves multiple requests at once" on Apple silicon (0.40.17); `OLLAMA_NUM_PARALLEL`, default chosen from memory | Continuous batching, paged KV (strongest) | "Max concurrent predictions" (default 4) via continuous batching, documented for llama.cpp; MLX "coming soon" | Not documented; docs say a quantised KV cache runs one request at a time |
| Model management | Pull, swap, `OLLAMA_MAX_LOADED_MODELS`, `OLLAMA_KEEP_ALIVE` (default 5 min) | One model per `vllm serve` process | JIT load with idle TTL | One model, switch per request |
| Structured output / tools | JSON schema `format`, tool calling (documented) | xgrammar/guidance backends; tool parsers (documented) | Listed; not verified in this study | Not documented |
| Embeddings | Yes (qwen3-embedding, embeddinggemma, nomic) | Experimental | `/v1/embeddings` | Not documented |
| LoRA | Via Modelfile adapters | Served per request by name (`--enable-lora`); runtime loading flagged as a security risk | Not verified | `adapters` per request |
| Default bind | `127.0.0.1:11434` | Set by `--host`; docs say `--api-key` alone is not enough (some routes unauthenticated) | `localhost:1234` | `localhost:8080`; docs say "not recommended for production" |
| Already installed here | Yes | No | App yes | No |

Sources: [Ollama MLX post, 2026-03-30](https://ollama.com/blog/mlx-apple-silicon); [Ollama MLX performance, 2026-06-11](https://ollama.com/blog/mlx-performance); [Ollama releases](https://github.com/ollama/ollama/releases) (0.40.17 to 0.40.22, Nov-Dec 2026); [Ollama FAQ](https://docs.ollama.com/faq); [vLLM structured outputs](https://docs.vllm.ai/en/latest/features/structured_outputs/), [tool calling](https://docs.vllm.ai/en/latest/features/tool_calling/), [LoRA](https://docs.vllm.ai/en/latest/features/lora/), [security](https://docs.vllm.ai/en/latest/usage/security/); [LM Studio docs](https://lmstudio.ai/docs); [mlx-lm server](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md). All read 2026-12-15. Not verified: licences of each engine, LM Studio terms for automated use.

**What vLLM really adds** (and whether the factory needs it): continuous batching and paged attention (gain with concurrency; the factory runs local tasks one at a time); tensor parallelism (needs several GPUs; irrelevant on one Mac); OpenAI-compatible API (every candidate has one); structured output and LoRA serving (Ollama covers structured output; LoRA only matters once the factory trains adapters, which it does not). **What Ollama gives here:** installed, simple lifecycle (load on demand, unload on idle), one config surface of environment variables.

**Fine-tuning:** vLLM does not train. On a Mac the training tool would be `mlx-lm` LoRA, on a GPU box `peft` or similar; both are out of scope until the factory has data worth training on (no such data exists today).

## 5. Recommended local models and task table

### 5.1 Method and honesty
- Decode speed is bound by memory bandwidth: single-stream tokens per second is roughly `bandwidth / bytes read per token`, times an efficiency factor. With 150 GB/s and an assumed efficiency of 0.5 to 0.7, a model whose active weights are 6 GB gives about 12 to 17 tok/s. **These are estimates from that formula, not measurements on this Mac and not benchmarks of the models.** Published numbers (for example Ollama's 112 tok/s on Qwen3.5-35B-A3B) come from machines with more than 32 GB and several times the bandwidth; they do not transfer.
- File sizes are from the model pages read on 2026-12-15 ([mlx-community/Qwen3.5-9B-4bit](https://huggingface.co/mlx-community/Qwen3.5-9B-4bit) 5.95 GB; [gemma-4-12b-it-4bit](https://huggingface.co/mlx-community/gemma-4-12b-it-4bit) 6.74 GB; [gemma-4-E4B-it-4bit](https://huggingface.co/mlx-community/gemma-4-E4B-it-4bit) 5.15 GB; Ollama library pages for [gemma4](https://ollama.com/library/gemma4), [qwen3.5](https://ollama.com/library/qwen3.5), [qwen4](https://ollama.com/library/qwen4), [gpt-oss](https://ollama.com/library/gpt-oss), [qwen3-embedding](https://ollama.com/library/qwen3-embedding)). The KV cache comes on top and grows with context; its size per model was not published in what I read, so each model's usable context must be **measured** in the spike (Q2). Ollama's default context is 4096 tokens: every task must set its own.
- **Quality on factory tasks is unmeasured.** No source ranks these models on our tasks. The adoption rule is evidence, as in P-8: a task moves to a local model only after it passes its own fixture set against the Claude baseline.

### 5.2 What fits (budget about 7 GB for weights + KV, one model loaded)

| Tier | Model (4-bit) | Weights | Fits box + macOS? | Decode estimate (single stream) | Notes |
|---|---|---|---|---|---|
| Embedding | `qwen3-embedding:0.6b` | 0.64 GB | Yes, always | not applicable (prefill-bound) | 32K context; embeddinggemma (0.62 GB, 2K context) and nomic-embed-text (0.27 GB, 2K) are smaller-context alternatives |
| Small | Gemma 4 E4B | 5.2 GB (MLX) / 6.6 to 9.5 GB (Ollama builds) | Yes, loaded on demand | about 15 to 30 tok/s (large share of the file is embeddings, so bytes read per token are lower; unmeasured) | 128K context, tools; licence "gemma" terms to read before use |
| Mid | Qwen3.5-9B | 6.0 GB (MLX, already on disk as LM Studio build) / 6.6 to 7.6 GB (Ollama) | Yes, if the box is at 8 GB and the guard passes | about 12 to 17 tok/s | Apache-2.0 (HF card), 256K context, tools and thinking |
| Mid, strongest that fits | Gemma 4 12B | 6.7 GB (MLX) / 7.7 to 8.0 GB (Ollama) | Tight: needs box at 8 GB, small context, guard | about 10 to 15 tok/s | 256K context, text and image; no licence shown on the pages read |
| Does **not** fit | gpt-oss 20B (14 GB), Gemma 4 26B-A4B (16 to 19 GB), Qwen3.8 27B (16.1 GB), Qwen3.5 35B (22 GB), Qwen4 35B-A3B (36 to 37 GB) | | No: above the ~13.5 GB GPU limit or leaves nothing for the box | | The MoE models read few weights per token but must still hold all of them in memory |

### 5.3 Task to model table

| Factory task | Where | Local model (first choice → alternate) | Why / guard |
|---|---|---|---|
| Spec and ADR reading, summaries for the human | Local, mid | Qwen3.5-9B → Gemma 4 12B | Read-only text to text; a human reads it; no verdict depends on it |
| **Writing** specs, ADRs, stories | **Claude** | none | Judgement; spec writer is Sonnet (ADR-0063) |
| Test authoring | **Claude** | none | ADR-0063: a weaker model writes tests from the implementation; protected tests are the quality floor |
| Developer, architect, planner, designer | **Claude** | none | Judgement and code |
| Reviewer (bug hunting), verifier, any gate verdict | **Claude** | none | Independence and judgement (UN-4); the Local-Agent trial produced FIX-7..11 |
| Code review triage (group, deduplicate, label the reviewer's findings; no new findings) | Local, mid | Qwen3.5-9B | Output is a reordering of findings that exist; a script checks that every input finding appears once |
| Commit messages, PR titles, PR body drafts from a diff | Local, small | Gemma 4 E4B → Qwen3.5-9B | Low stakes; length and format checked by script |
| Log and CI triage (classify failure cause, extract the failing lines) | Local, small | Gemma 4 E4B (structured output) → Qwen3.5-9B | JSON-schema output; low confidence or invalid schema → Claude Haiku (ADR-0063 tier `small`) |
| Embeddings and search over specs, ADRs, handoffs | Local, embedding | `qwen3-embedding:0.6b` | Cheapest and most private use; index stays on disk |
| Board sync narrative | Script first | Gemma 4 E4B for the prose only | The numbers come from records (UN-18); the model only words them |
| Intake classification (design 02, tier `small`) | Local, small, later | Gemma 4 E4B → Claude Haiku | Not before W6 |
| Anything reading secrets, `.env`, tokens | **Neither** | | Secrets are never put in a prompt (ADR-0068 floors) |

Expected saving: modest. These tasks are small; the saving is subscription usage and latency on side tasks, and it must be measured per task (P-3, P-12) before the study's cost is justified. If the measurement shows a task costs the factory more attention than it saves, it goes back to Claude by changing one line.

## 6. Configuration design

### 6.1 Where it lives
- **Today:** `agents:` in `.factory/project.yaml` holds `model`, `effort`, `cache_ttl` per agent; `readAgentSettings` in `packages/kernel/src/story/config.ts` validates it and `packages/kernel/src/engine/invocation.ts` passes `--model` and `--effort` to the Claude Code CLI. There is **no provider or routing layer**: models are plain strings, and the only engine is Claude Code (ADR-0065 removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from every engine process).
- **Designed, not built:** [design 12](../design/12-configuration.md) already sketches `providers` (including `kind: ollama`), `tiers`, `confidentiality` and per-agent `fallback`, layered factory → company → project → agent (ADR-0034). This study adds what that sketch lacks: **helper tasks** (LLM calls that are not one of the 14 agents), **model resource limits**, **guards**, and an **engine-neutral provider kind**.
- **Rule:** local models are reached by kernel scripts over HTTP (OpenAI-compatible API). They are **not** a way to run the Claude Code agent loop on a local model: that would route around ADR-0065 and put a 12B model in a judgement role.
- Proposed home: company/factory defaults in the factory configuration file of design 12; project overrides in a new `tasks:` and `local:` section of `.factory/project.yaml`; one reader next to `readAgentSettings` with the same problem-list style (`TASK_ROUTE_INVALID`, ...). Wave: with UN-7/UN-8 (W6); nothing in W2 to W5 depends on it.

### 6.2 Schema sketch (names not final)

```yaml
# factory/company defaults, overridable in .factory/project.yaml
providers:
  anthropic: { kind: anthropic, auth: subscription }            # ADR-0065, unchanged
  local:
    kind: openai-compatible        # Ollama, vllm-metal, LM Studio and mlx-lm all expose this
    engine: ollama                 # informs engine-specific options only; swapping engines = change base_url + engine
    base_url: http://127.0.0.1:11434/v1
    reach: host                    # host | box-tunnel (see 6.4)
    auth: none                     # or { env: LOCAL_LLM_KEY } for engines that take a bearer key
    limits:
      max_loaded_models: 1
      max_concurrent: 1
      keep_alive: 3m
      default_ctx: 16384
      kv_cache: q8_0               # Ollama OLLAMA_KV_CACHE_TYPE; engine-specific keys live under engine_options
    guards:
      min_free_memory_gb: 5        # refuse to load below this; task falls back (6.3)
      max_wait: 60s                # queue wait before fallback
    engine_options: {}             # passed through verbatim: Ollama env, vLLM --gpu-memory-utilization, etc.

models:                            # a model is a name for an engine id plus its measured facts
  local/embed:    { provider: local, id: qwen3-embedding:0.6b, kind: embedding, ctx: 32768, mem_gb: 0.7 }
  local/small:    { provider: local, id: gemma4:e4b,   ctx: 16384, mem_gb: 6.0, capabilities: [structured_output, tools] }
  local/mid:      { provider: local, id: qwen3.5:9b,   ctx: 16384, mem_gb: 7.0, capabilities: [structured_output, tools] }
  local/mid-plus: { provider: local, id: gemma4:12b,   ctx: 8192,  mem_gb: 8.0, capabilities: [structured_output, tools] }

tasks:                             # helper tasks: an LLM call made by a kernel script, not an agent
  commit-message:
    route: [local/small, anthropic/claude-haiku-5-5]         # first that is available and passes its guards
    data_ceiling: internal                                   # ADR-0027: checked against the provider's allowed levels
    secrets: deny                                            # input is scanned (gitleaks rule set) before send; a hit fails the call, no fallback
    output: { max_chars: 200, format: conventional-commit }  # script-checked
  ci-triage:
    route: [local/small, local/mid, anthropic/claude-haiku-5-5]
    output: { schema: schemas/ci-triage.json }               # invalid output counts as failure, next in route
    min_confidence: 0.7
  review-triage:
    route: [local/mid, anthropic/claude-haiku-5-5]
    output: { schema: schemas/review-triage.json, must_cover_input: true }
  spec-summary:
    route: [local/mid, anthropic/claude-sonnet-5-5]
  embed-search:
    route: [local/embed]
    fallback: none                 # fail closed: the index never silently mixes embedding models
  board-narrative:
    route: [local/small]
    fallback: skip                 # the board shows numbers without prose

agents:                            # ADR-0063, unchanged; a local model is refused here
  test-author: { model: claude-opus-5-5, effort: medium }
  # `local/*` in agents: is a validation error unless allow_local_agents: true (default false, no wave plans it)

routing_evidence:                  # P-8: promotion to local needs a passed fixture set
  require_eval: true
  eval_set: .factory/evals/        # fixtures per task; baseline = the Claude route
  audit_sample: 0.1                # share of local outputs re-checked by the Claude route and logged
```

### 6.3 Behaviour
- **Resolution** (script, recorded in the run record like every config, design 12): for a task, walk `route`; a step is skipped if the provider is unreachable, the guard fails (free memory), the model lacks a required capability, the confidentiality level is not allowed, or the previous attempt returned invalid or low-confidence output. The last step failing fails the task unless `fallback: skip`.
- **Records:** every call writes provider, engine, model id and digest, context, input and output tokens, wall time, route position, fallback reason (design 11: local models are measured in time). Required to answer "which model makes many errors" (P-1) for local models too.
- **Quality loop:** `audit_sample` re-runs a share of outputs on the Claude route and logs agreement; a task whose agreement falls under a threshold is switched back and alerted (P-1, P-8).
- **Memory guard** implements section 2: one model loaded, unload on idle, no load when memory is low.
- **Changing engine** (Ollama → vllm-metal or LM Studio) is `engine` + `base_url` + `engine_options`; no task changes. This is the seam that keeps the vLLM question open.

### 6.4 Security and the box
- **No LAN exposure.** Ollama binds `127.0.0.1:11434` by default ([FAQ](https://docs.ollama.com/faq)). `OLLAMA_HOST=0.0.0.0` is not allowed by this design; vLLM, LM Studio and mlx-lm are started with an explicit loopback `--host`. vLLM's own security page says `--api-key` does not cover every route, so a vLLM server would also sit behind loopback only.
- **Box access.** ADR-0071 refuses outbound private ranges, so the box cannot call a Mac service by its LAN address, and the Lima gateway `192.168.5.2` is refused except DNS and DHCP. Options, in order of preference: (1) **host-initiated reverse tunnel**: the Mac opens an SSH forward into the box (`-R 11434:127.0.0.1:11434` over the Lima SSH port) so the box sees `127.0.0.1:11434`; loopback is already allowed and nothing is added to the firewall, and the host decides whether the tunnel exists; (2) a reach-list line for the gateway port, which depends on the box-spike test A6 of whether the gateway reaches host loopback; (3) `OLLAMA_HOST=0.0.0.0`: rejected (LAN exposure). Option 1 is **not tested** in this study.
- **Who calls the model.** Kernel scripts only. The agent's engine sandbox network allowlist (SEC-089) does not include the local endpoint, so a Claude agent cannot talk to local models or read their prompts.
- **Data.** Local is the *more* private path (ADR-0027 lists local for `restricted`). Input is still scanned for secrets before sending, because the model runs on the owner's Mac next to everything else and its logs are plain files; prompts and outputs are logged under the retention rule of UN-9 (P-2).
- **Supply chain.** Models are downloaded weights from public hubs. The engine and model digests are pinned in the config and recorded per run; a download needs the owner's approval each time (no automatic pulls); licences are checked before a model is allowed (Gemma terms, Qwen Apache-2.0 per HF card; not all pages showed a licence).
- **Secrets to local models:** `secrets: deny` by default; a per-task override needs an explicit owner decision recorded as an ADR line.

## 7. When vLLM becomes the right engine

| Trigger | What changes |
|---|---|
| A Linux machine with an NVIDIA GPU (24 GB or more) joins the box story (ADR-0071 VPS / remote box) | vLLM's CUDA path is its home ground: continuous batching, paged attention, tensor parallelism. The same `providers.local` block with `engine: vllm` and a `base_url` |
| A Mac with 64 GB or more | Bigger models fit next to the box; vllm-metal's concurrency gains show (published results are on 64 GB machines) |
| Measured queueing: more than three local requests waiting in normal use | Batching starts to pay; spike vllm-metal against Ollama on the same fixtures |
| The factory trains or buys a LoRA adapter for a task | vLLM's multi-adapter serving matters |
| vllm-metal leaves "experimental" for the features the factory uses and has benchmarks on M3-class chips | Re-run this study's section 3.2 |

## 8. Proposed next steps (none started)

1. **Record UN-20 and P-33** ([04](04-user-needs.md)): done in this PR.
2. **Spike S-1 (later, with W6 specs; needs owner approval for downloads):** on this Mac, with the engine already installed, pull `qwen3-embedding:0.6b`, `gemma4:e4b` and `qwen3.5:9b` (the last also exists as an LM Studio MLX build, 5.6 GB); measure per model: load time, tokens/s at contexts 4K, 16K and 32K, peak memory, behaviour with the box running three builds, on **three fixture tasks** (CI triage, commit message, review triage) against the Claude Haiku route. Output: the numbers that replace the estimates of section 5, and a go/no-go per task.
3. **Spike S-2 (optional, only if S-1 shows queueing):** install `vllm-metal` next to Ollama, same model, same fixtures, concurrency 1, 2, 4, with `--gpu-memory-utilization` low; compare.
4. **Specs (W6):** the `providers` / `models` / `tasks` reader and resolver, the route walker with guards, the records, the tunnel helper in the box recipe. Folded into UN-7 and UN-8.

## 9. Open questions for the owner, each with a recommendation

| # | Question | Recommendation |
|---|---|---|
| Q1 | Adopt vLLM now, alongside or instead of Ollama? | **No.** Keep Ollama, keep the engine-neutral seam, revisit on the section 7 triggers. |
| Q2 | Run spike S-1 (downloads of about 1 to 8 GB models, measurements)? | **Yes, but later**, at the W6 specs, so the numbers feed the design. Ask again then; no download before. |
| Q3 | Default engine for local models: Ollama or LM Studio headless (both installed)? | **Ollama**: daemon, load-on-demand and idle unload, documented parallel and memory settings. LM Studio documents parallel requests for llama.cpp only ("MLX coming soon"). |
| Q4 | Which models to trial first? | `qwen3-embedding:0.6b`, `gemma4:e4b`, `qwen3.5:9b`. Gemma 4 12B only if the 9B is clearly short of quality and the box is at 8 GB. |
| Q5 | Memory policy when local inference is on: box at 8 GB and a free-memory guard, or box at 10 GB and no resident local model? | **Box 8 GB + guard.** Measured peak for three builds was about 5 GB; 8 GB suffices and leaves room for one model. |
| Q6 | May local models receive project code and specs at confidentiality `internal`, with a secret scan, never secrets? | **Yes**, local is the more private path; secrets stay out by default. |
| Q7 | How does the box reach the host's engine? | **Host-initiated reverse tunnel**, no firewall exception; never `OLLAMA_HOST=0.0.0.0`. Needs a test in the box spike (A6). |
| Q8 | How was the Qwen "35B-A3B" Local-Agent trial served (cloud tag, another machine, heavy swapping)? | Tell me, so the study can say whether that trial's weakness was the model or the setup. It does not change the recommendation: the model does not fit locally. |
| Q9 | Do you want fine-tuning in scope? | **Not now.** vLLM does not train; no labelled factory data exists. Revisit after S-1 and after the error ledger (UN-5) holds real cases. |
| Q10 | Hardware: buy for local inference (Mac with 64 GB or more, or a Linux GPU machine)? | **Not before** S-1 shows how much helper-task volume exists. A 24 GB GPU Linux machine used as a remote box (ADR-0071) would serve both CI and vLLM and is the cleanest path to the fit described in section 7. |

## 10. Sources (all read 2026-12-15 unless noted)
- vLLM: [CPU installation](https://docs.vllm.ai/en/latest/getting_started/installation/cpu/) (page dated 2026-11-17), [features](https://docs.vllm.ai/en/latest/features/) (2026-10-30), [structured outputs](https://docs.vllm.ai/en/latest/features/structured_outputs/) (2026-11-26), [tool calling](https://docs.vllm.ai/en/latest/features/tool_calling/) (2026-12-12), [LoRA](https://docs.vllm.ai/en/latest/features/lora/) (2026-12-15), [security](https://docs.vllm.ai/en/latest/usage/security/).
- vllm-metal: [vLLM blog 2026-09-22](https://vllm.ai/blog/2026-09-22-vllm-metal-v0-28-0), [docs](https://docs.vllm.ai/projects/vllm-metal/en/latest/installation/), [Docker blog 2026-02-26](https://www.docker.com/blog/docker-model-runner-vllm-metal-macos/).
- Ollama: [MLX preview 2026-03-30](https://ollama.com/blog/mlx-apple-silicon), [MLX performance 2026-06-11](https://ollama.com/blog/mlx-performance), [releases](https://github.com/ollama/ollama/releases), [FAQ](https://docs.ollama.com/faq), [structured outputs](https://docs.ollama.com/capabilities/structured-outputs), [tool calling](https://docs.ollama.com/capabilities/tool-calling).
- Others: [mlx-lm server](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md), [LM Studio docs](https://lmstudio.ai/docs), [MLX wired limit](https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.set_wired_limit.html), [Lima krunkit](https://lima-vm.io/docs/config/vmtype/krunkit/), [Red Hat, 2025-09-18](https://developers.redhat.com/articles/2025/09/18/reach-native-speed-macos-llamacpp-container-inference), [MacRumors, 2023-10-31](https://macrumors.com/2023/10/31/apple-m3-pro-less-memory-bandwidth).
- Model-ranking blogs consulted for candidate names only (no benchmark of ours rests on them): the 2026 "best local LLM for Mac" guides returned by search; they disagree with each other and none tests an 18 GB machine.

## 11. Limits of this study
- Read-only: nothing installed, downloaded or started; no model was run on this Mac. Every tokens-per-second figure for this machine is an estimate from a formula, flagged as such.
- Web sources are vendor posts and documentation as of 2026-12-15; the Ollama MLX default status and several licences were not confirmed.
- The wired-memory limit (about 75 %) and the macOS and apps footprint (4 to 5 GB) are assumptions to be measured.
- The box-spike facts come from ADR-0071 and the spike handoff, which were on unmerged branches (PR #131, #132) at the time of writing; both were merged on 2026-12-15 (UTC).
