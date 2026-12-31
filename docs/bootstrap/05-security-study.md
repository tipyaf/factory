# 05 — Security study: the apps the factory builds, and the factory itself

- Date: 2026-12-15. Status: study **accepted by the owner on 2026-12-15** (see "Owner decisions" at the end); nothing is installed yet. Changed on 2026-12-31 by the user: from W5 on, a hole that the penetration test confirms stops the release, and the owner cannot accept it ([ADR-0079](../decisions/ADR-0079-no-legacy.md)); the lines below that said otherwise are corrected.
- Scope: what is already covered, what is missing, which tools close the gaps, in which wave, and whether ARTEX belongs in the factory.
- Method: repository state read on `main` (`.github/workflows/ci.yml`, `.gitleaks.toml`, `packages/kernel`, ADR-0068, `docs/analyses/security-checklist-w3-w5.md`), GitHub settings read through the API, ADR-0071 read from PRs #131/#132 (not merged), ARTEX read through `gh api` only (nothing cloned, installed or run, none of its code copied).
- Limits: facts about ARTEX come from its README, SECURITY.md and docs as of 2026-12-15, not from running it. Licences and prices of the other tools are from the author's knowledge and **must be re-checked when a tool is pinned**.

## 0. Summary

| Question | Answer |
|---|---|
| Is the factory's own security planned? | Mostly yes: ADR-0068 (accepted) + 96 `SEC-nnn` checklist items + ADR-0071 (box; Accepted with amendments on 2026-12-15). The gap is **execution**, not design: several ADR-0068 §6 items are not in CI yet. |
| Are the *built apps* covered? | No. ADR-0068 secures the factory; nothing scans, attacks or monitors the code and deployments the factory produces, beyond tests and independent review. This is the real gap. |
| ARTEX? | **Conditional go, as a pilot, then a gate on staging only (W5).** Since 2026-12-31 a hole that it confirms stops the release from W5 on (section 6, Q5; the study advised no blocking gate before W6). Not on the factory host, not with its offensive skills on. See §2.7. |
| Cheapest big wins | (1) CodeQL + `pnpm audit` + `dependabot.yml` + zizmor in CI (W3, all S), (2) a generated-app security template (gitleaks, SAST, SCA, headers) (W3–W4), (3) untrusted-output boundary in kernel prompts (W3). |

## 1. Threat model (short)

Assets and actors are in ADR-0068 §8. This table is the delta view, per target, ordered by likelihood × impact. Status: **covered** = a control exists and runs; **planned** = decided, not built; **gap** = nothing.

| # | Target | Risk | Today | Main control (where) |
|---|---|---|---|---|
| A1 | App | Vulnerable generated code (injection, broken authz, XSS, SSRF) | gap (tests + review only) | SAST gate, security rules in lot specs (§3 SAST) |
| A2 | App | Vulnerable, malicious or hallucinated dependency | partial (frozen lockfile; Dependabot alerts on) | SCA gate, release-age rule, install scripts off (§3 SCA) |
| A3 | App | Secret in generated code, config or logs | partial (gitleaks guards **this repo**; per generated project unconfirmed) | gitleaks template in project bootstrap |
| A4 | App | Insecure container / IaC / deploy config (root, open ports, public storage) | gap (no deploy yet) | IaC + image scan before W5 deploy |
| A5 | App | Running staging/prod is exploitable (authn/authz, misconfig, outdated runtime) | gap | DAST, then autonomous pentest on staging (§2, §3) |
| A6 | App | Real data or live third-party credentials in staging | gap (not specified) | Rule: staging uses synthetic data and test-mode integrations only |
| B1 | Factory | **Prompt injection** through tool output (repo files, issues, web pages, CI logs, scan findings) steers an agent | partial (ADR-0068 §5 rule; no mechanical boundary) | Untrusted-output wrapper + least-privilege run (§3 agent hardening) |
| B2 | Factory | Agent reads or exfiltrates secrets (SSH keys, `gh` token, engine login) | covered on macOS (SEC-089 strict sandbox, deny lists), planned on Linux | ADR-0068 §5.1, ADR-0071 wall 2 |
| B3 | Factory | Agent escapes its worktree, pushes to `main`, reaches the home network | partial (ruleset blocks force-push/delete; since 2026-12-15 it also requires the checks "Secret scan (gitleaks)" and "Lint, typecheck, test"; no required reviews) | Box wall 1 + 2 (ADR-0071), GitHub App with minimum rights (SEC-096), required status checks |
| B4 | Factory | Supply chain: npm package, GitHub Action, Claude Code binary, `curl \| bash` installer of the box | partial (Actions pinned by SHA, gitleaks + Claude Code pinned by checksum) | `pnpm audit`, `minimumReleaseAge`, zizmor, signed installer (§3 supply chain) |
| B5 | Factory | CI and GitHub tokens abused (public repo: fork PRs, over-broad workflow token, machine-account key) | partial (`contents: read`, `persist-credentials: false`, no `pull_request_target`) | ADR-0068 §6 + GitHub App short-lived tokens |
| B6 | Factory | Box/VM compromised, lateral move to the host or LAN | planned (ADR-0071 nftables, no sudo, rootless Docker) | Spike results (PR #132) |
| B7 | Factory | **Orchestrator and child sessions**: broad permission modes, notes/coord files read as instructions, memory poisoning, runaway cost | gap (conventions only) | Notes are data; per-session least privilege; budgets (§4 step 9) |
| B8 | Factory | The security tool itself is an attack surface (Docker socket, offensive skills, fast-moving unreviewed code) | n/a yet | Dedicated VM, pinned digest, scope enforced outside the tool (§2.7) |
| B9 | Factory | Takeover of the owner's GitHub/Google account | planned (ADR-0068 R-2: provider 2FA, passkey step-up W5) | Existing |

Top three to act on: **B1** (no mechanical boundary), **A1/A2/A5** (the built apps have no security gate at all), **B3** (merge to `main` needs no review; its two required checks date from 2026-12-15).

## 2. ARTEX in depth

Source: `github.com/baarai/artex`, read through `gh api` on 2026-12-15. Prior notes: `factory-handoffs/artex-design-notes.md` (six design ideas for the box spike, read-only) and P-32.

### 2.1 What it does

A self-hosted, LLM-driven pentest platform in one Go binary (+ embedded Next.js UI, PostgreSQL). A **planner** splits a goal into intents, **workers** run real tools (Kali-style tools, HTTP, headless browser) and write results into two graphs: an *asset graph* (domains, services, endpoints) and a per-task *exploration graph* (goal, intent, fact, finding). Autonomy controls claimed: operator approvals, scope/deny gates on asset insertion, argv-prefix rules, token and turn budgets, a "noise governor", prompt-injection framing of tool output, a per-task egress proxy that checks scope on the final dialled address, one non-root read-only worker container per task (caps dropped, no-new-privileges).

### 2.2 Quality of its evidence

| Claim | What the docs say | Reading |
|---|---|---|
| Findings tied to proof | A recording MITM proxy captures traffic; `prove_goal` closes a goal with an HTTP finding only when verified captured traffic is bound to it; retests exist | Strong design, which is exactly what the factory needs (request + response per finding). |
| ...but | Traffic capture and "Agent Auto Traffic Binding" are **off by default**; binding costs tokens; with a small local model "findings appear, goals stay open, and the task ends on its timeout" (its own `docs/local-models.md`) | Evidence quality depends on settings and model strength. Must be verified in our pilot, not assumed. |
| Benchmarks | A harness for XBOW-format challenges exists (`docs/XBOW_BENCHMARK.md`); I found **no published score** in the part I read | No independent accuracy figure. Measure on our own vulnerable fixture app first (true/false-positive rate, cost per finding). |
| Isolation | Docker worker per task, internal network, domain/CIDR proxy, `ARTEX_SANDBOX=required` default; its own design doc says the audit and independent action-authorization design is **not yet shipped** | Good intent, partly implemented. The factory must not rely on it alone for scope (§2.7: scope is also enforced by our firewall). |
| Known residual risks (its own words) | Shared-browser Chromium runs with `--no-sandbox` on Linux; agent processes share a UID | Honest disclosure; reinforces "dedicated VM, no credentials inside". |

### 2.3 Maturity and maintainers

| Signal | Value (2026-12-15) | Reading |
|---|---|---|
| Repo created | 2026-10-08 (68 days old); description says "community continuation of Autumn-27/ARTEX" | The upstream `Autumn-27/ARTEX` returns 404 (renamed, removed or private): provenance chain is unclear. |
| Stars / forks / watchers | **42,784 / 15,391 / 271** | Fork-to-star ratio 36 % and watcher-to-star 0.6 % are far outside what organic repositories usually show (about 10–15 % and 1–3 %). Could be viral reach or inflated counts; I could not verify (the stargazer list is not readable). **Treat popularity as zero evidence of quality.** |
| Activity | ~2,970 commits in 68 days; commits within the last hour; CI on `main` green; releases v0.5.1 → v0.7.2 roughly every 1–2 weeks | Very fast churn: pre-1.0, "main may change at any time" (SECURITY.md). |
| Maintainers | Top contributor `BaaRai` ≈ 56 % of commits (1,677); next contributors 381, 63, 61, … | Single-maintainer concentration (bus factor 1), with a large flow of outside PRs and bot workflows: review depth is unknown. |
| Release hygiene | Release zips for 5 platforms, `SHA256SUMS`, a CycloneDX SBOM (`.cdx.json`), multi-arch image on `ghcr.io/baarai/artex` | Good: we can pin by version + checksum/digest, as we do for gitleaks and Claude Code. No signature/provenance seen. |
| Security process | `SECURITY.md` with private advisory reporting; "only the latest release line receives fixes" | Means we must track releases, not stay on an old pin. |

### 2.4 Licence consequences (AGPL-3.0)

Not legal advice; the user should confirm once.

| Case | Consequence |
|---|---|
| Run the **unmodified** released image/binary as a separate service, talk to it through its HTTP API (or MCP) | AGPL §13 (offer source to remote users) applies to *modified* versions that users interact with. Unmodified: we only owe the upstream licence notice; the factory (MIT) is not a derivative. This is the intended use. |
| Patch it, rebuild it, or vendor a fork | We become a modifier: source offer to everyone who uses our instance over a network. Avoid. |
| Import its Go packages, copy its code, skills, prompts, compose files, Dockerfiles or its Python client (`xbow_bench.py`) into the factory | Derivative risk and AGPL contamination. **Forbidden** (already the rule in the design notes). Write our own thin client from the documented API. |
| Ideas (egress allowlist, Landlock table, acceptance checklist, nonce-tagged output) | Ideas are not copyrightable; reimplement independently (ADR-0071 spike does this). |
| Findings, reports, evidence it produces | Data about our own apps; not covered by the licence. |

### 2.5 Offensive features to fence off

ARTEX is an offensive tool. Its skill folder alone includes `edr-bypass-re` (EDR/AV evasion research, MITRE T1562), `android-surface` (APK analysis, ADB broker), `ghidra`/`rea` (reverse engineering), `bbot-recon` and `scopesentry` (external recon and subdomain discovery), `patch-diff`, plus traffic tamper/rewrite hooks, transparent SOCKS capture, a "turbo" mode that skips operator approvals, a chat bridge and a browser extension. None of that is needed to test our own web app.

| Fence | How (to verify in the pilot; if ARTEX cannot enforce it, that is a no-go) |
|---|---|
| Skills allowlist | Enable only web/API testing skills (`api-recon`, `api-security`, `nuclei-scan`, `finding-evidence`, `playwright-cli`; `ai-app-security` for LLM-based apps). Disable the rest in its configuration; check the skill list through its API on each start. |
| Target scope | One staging host set, exact names; no recon/subdomain expansion; scope created by the **kernel**, never by the agent or the UI user. |
| Network | The pentest VM's firewall allows only the staging IPs, the LLM endpoint and nothing else, independent of ARTEX's own proxy. |
| Approvals | `turbo` off; first runs with human approval of each action class. |
| Browser extension, chat bridge, notifications, MCP server exposure | Not installed / disabled. |
| Time and rate | Window (e.g. 60 min), request rate cap, kill switch (stop the VM). |

### 2.6 LLM cost

No price list exists in the docs. Drivers: planner + workers run concurrently (≈ workers + 3 concurrent model calls, per its local-models doc), long contexts, traffic binding adds tokens. Budgets exist (token and turn caps per task). **Unknown until measured**; plan for a hard cap per scan (tokens and EUR), set in ARTEX and in the LLM endpoint's own spend limit.

Constraint specific to us: the factory runs agents on the owner's **subscription login, never an API key** (ADR-0065, ADR-0068 §6). ARTEX needs an OpenAI/Anthropic-compatible endpoint: that means a pay-per-token API key (a new secret, SEC-091) or a **local model** (Ollama, vLLM). A subscription login must not be shared with a third-party tool. This is open question Q2.

### 2.7 Integration design

| Aspect | Design |
|---|---|
| Where it runs | A **dedicated pentest VM** (a second Lima VM on the Mac, or a small VPS), **not** the factory host and **not** the factory box. Its runner needs the Docker socket (root-equivalent), so the VM is the blast radius. No host mounts, no factory credentials, no git/GitHub token, no engine login. Created and destroyed per scan from a recipe (like the box), image pinned by digest. |
| Network | VM egress allowlist (nftables, ADR-0071 style): staging target IPs, the LLM endpoint, nothing else. The factory reaches ARTEX's API only through an SSH tunnel or a single reach-list entry; ARTEX never calls into the factory. |
| What it targets | **Only the staging deployment** of a generated app (ADR-0032: staging then production), produced by the W5 deploy step. Never production, never the factory, never a URL read from agent output. Staging holds synthetic data and test-mode integrations (A6). |
| Scope file | Written by the kernel from the deployment record: host(s) and ports, excluded paths (logout, payment, destructive admin), rate cap, time window, token/EUR budget, skill allowlist, test accounts. Hash recorded in the audit log (ADR-0068 §7). ARTEX is configured from it through its API; the scope is not editable from ARTEX's UI by the agent. |
| When | New gate **`pentest`** between "staging deployed" and "promote to production". W4: manual pilot against a fixture app. From W5: gate on releases; a *confirmed* hole stops the release (user, 2026-12-31; before, the gate only advised in W5 and stopped high/critical confirmed findings from W6). Never on every story (cost, noise). |
| How findings come back | Kernel adapter (our own client, HTTP API only) pulls findings: id, title, severity, CWE, asset, request/response evidence, retest status. Each confirmed finding becomes an **error-ledger entry with its evidence** and a fix request in the hotfix/fix loop (ADR-0067); after the fix and redeploy to staging, ARTEX **retests** that finding; the gate closes only when retests pass: the owner cannot accept a confirmed hole (user, 2026-12-31). Evidence is redacted (SEC-011) and handed to agents inside the untrusted-output boundary (B1): it contains attacker-controlled text from the target. |
| Who approves | Owner, in the first N runs: scope + budget before each scan. Later, the kernel may start scans for staging scopes it generated, but the owner approves: any change of target, any non-staging target, any widening of skills. They cannot accept a confirmed hole or override its block (user, 2026-12-31). All as audit events. |
| Failure handling | Scan over budget, tool crash, or scope violation (egress log shows a non-allowed destination) → VM destroyed, gate = *error*, owner alerted immediately (security events are immediate, ADR-0068 §7). |

### 2.8 Recommendation

**Conditional GO — pilot first, then the gate.** The study advised no blocking gate before W6; since 2026-12-31 a confirmed hole stops the release from W5 on (section 6, Q5).

Conditions (all required):

| # | Condition |
|---|---|
| C1 | The user (or a lawyer) confirms the AGPL reading of §2.4: unmodified, separate service, API only, nothing copied. |
| C2 | Pinned by released version + checksum/digest, never `main`; upgrade is a reviewed change; track its security advisories. |
| C3 | Runs only in the dedicated pentest VM, with firewall allowlist enforced outside ARTEX, no factory credentials. |
| C4 | Offensive skills disabled and verified (§2.5); if the tool cannot enforce a skills allowlist and scope, **no-go**. |
| C5 | Pilot on a fixture app we own (a deliberately vulnerable app plus one generated app) proves: findings carry request+response evidence, false-positive rate acceptable (suggest ≤ 30 % at first), cost per scan measured and capped. |
| C6 | LLM endpoint decided (Q2): a capped API key or a local model; never the subscription login. |
| C7 | A cheaper layer comes first (§3: SAST, SCA, ZAP baseline). ARTEX adds depth on top of these; it does not replace them. |

No-go regardless: running it on the factory host or box, pointing it at anything but our own staging, using its code, enabling EDR-bypass/Android/recon skills, tracking `main`.

Alternatives to evaluate in the same pilot, because bus factor 1 is a real risk: **Strix** and **Shannon** (autonomous web pentest agents; licences from memory: Apache-2.0 and AGPL-3.0 — verify), and a non-AI baseline (**OWASP ZAP** + **Nuclei**). If ZAP + Nuclei find the same issues at no LLM cost on our fixtures, ARTEX is a luxury and the gate can start without it.

## 3. Layered toolchain

Status column: **present** = running today; **partial**; **gap**. "Plugs in" names the CI job, kernel gate or step. Licences/prices outside ARTEX are from memory: re-check at pinning.

| Layer | Candidates (licence · local/cloud · cost) | Today | Plugs in |
|---|---|---|---|
| **SAST** | **CodeQL** (CLI under GitHub terms, free for public repos · cloud default setup or local CLI · free here) — **gap**: default setup `not-configured` (API) though ADR-0068 §6 wants it. **Semgrep CE** (LGPL engine; community rules under the Semgrep Rules License, fine for internal use · local · free) — gap. Also Opengrep (LGPL fork) | gap | Repo: GitHub setting (user). Generated apps: CI job `sast` + kernel gate `fx check sast` in the story verify stage; findings = error-ledger entries |
| **SCA** | **`pnpm audit`** (built in, free) — in ADR-0068 §6, **not in CI**. **OSV-Scanner** (Apache-2.0 · local · free; also reads lockfiles offline-ish). **Dependabot** (free; security updates **enabled**, but no `dependabot.yml`, so no weekly version/Actions updates). Socket (commercial, free tier; malicious-package heuristics) as optional | partial | CI job `deps`: `pnpm audit --audit-level high` + OSV-Scanner on `pnpm-lock.yaml`; `.github/dependabot.yml` (npm + github-actions, grouped, weekly); `minimumReleaseAge` 3 days in `pnpm-workspace.yaml` (absent today: file holds only `packages:`) |
| **SBOM** | **Syft** (Apache-2.0 · local · free), or `pnpm sbom`/CycloneDX npm plugin. ARTEX itself ships CycloneDX, a sign the format is mainstream | gap | Release step: SBOM attached to each factory release and each generated app image; **Grype** (Apache-2.0) or OSV on the SBOM for continuous matching |
| **Secrets** | **gitleaks** (MIT) pinned by version + SHA-256, history scan, canary tests, pre-commit/pre-push hooks (`.githooks`) — **present** for this repo. GitHub secret scanning + push protection: **enabled** (API). TruffleHog (AGPL-3.0, verifies live secrets; use only as an external CLI, optional) | present (repo); generated apps unconfirmed | Per generated project: bootstrap copies `.gitleaks.toml` template, hook and CI job; check `fx check secrets` runs on the project, not only on the factory repo |
| **IaC / container** | **Trivy** (Apache-2.0 · local · free; images, Dockerfiles, IaC, secrets) — pin by digest. **Checkov** (Apache-2.0) for Terraform/K8s. **Hadolint** (GPL-3.0, used as a CLI) for Dockerfiles. **Docker Bench / `docker scan`-style checks** for the box | gap (nothing to scan until containers/W5 deploy exist; box recipe is a script) | CI job `iac` on Dockerfile/compose/Terraform changes; before W5 deploy: gate `image-scan` on the built image; box recipe: ShellCheck + Trivy config scan |
| **DAST** | **OWASP ZAP** (Apache-2.0 · local Docker · free): baseline scan (passive, safe) then full scan on staging. **Nuclei** (MIT · local · free): templates for known CVEs/misconfigs. | gap | Gate `dast` after "staging deployed", before `pentest`; baseline in W5, authenticated scan in W6 |
| **Autonomous pentest** | **ARTEX** (AGPL-3.0 · self-hosted, LLM endpoint · LLM cost unknown). **Strix** (Apache-2.0 from memory), **Shannon** (AGPL-3.0 from memory), PentestGPT (MIT) as comparison | gap | Gate `pentest` (§2.7), W5: a confirmed hole stops the release |
| **Supply chain (pipeline)** | Actions pinned by commit SHA, `permissions: contents: read`, `persist-credentials: false`, no `pull_request_target`, Claude Code and gitleaks pinned by checksum — **present**. **zizmor** (MIT) / **actionlint** (MIT) workflow linters — ADR-0068 §6, **not in CI**. **OpenSSF Scorecard** (Apache-2.0, free, public repo). **npm/GitHub provenance + Sigstore cosign** (Apache-2.0) and **SLSA generator** for released artifacts. Signed commits: none (`git log` shows unsigned); ruleset "Protect main" has update/deletion/non-fast-forward, a required pull request (0 approvals) and, since 2026-12-15, the required checks "Secret scan (gitleaks)" and "Lint, typecheck, test"; **no required signatures** | partial | CI job `workflows-lint` (zizmor + actionlint, pinned); ruleset: add required status checks (`secrets`, `suite`, `deps`, `sast`); signed commits optional (GitHub App commits are signed by GitHub); provenance when the factory publishes releases (W5+) |
| **Agent / factory hardening** | Engine OS sandbox, strict mode, deny lists, network allowlist (SEC-089; macOS **present**, Linux in ADR-0071, Accepted with amendments on 2026-12-15, its Linux backend is lot 2.15 of [03-waves.md](03-waves.md)). Box nftables wall + canary, rootless Docker, no sudo (ADR-0071, **planned**). Container per run + per-run limits (SEC-090/093, W3, **planned**). GitHub App with minimum rights, short-lived tokens (SEC-096, **planned**). **Untrusted-output boundary** (nonce-tagged wrapper for repo files, web pages, CI logs, scan findings) — **gap**. DNS-driven egress allowlist, Landlock table, sandbox acceptance checklist (ARTEX ideas 1–3, reimplemented) — spike items. Audit log with hash chain (ADR-0068 §7, planned) | partial | Kernel prompt builder (wrapper); box spike acceptance items; `sandboxProblems` accepts Linux; W3 Runner lot |

## 4. Integration plan

Ordered. A step is in only because it closes a gap above. Effort: S ≤ 1 day, M ≈ 2–4 days, L > 1 week. "Needs" says what must exist first: **REQ** (new request through the specs gate), **ADR**, or **User** (a repository setting only the owner can change, ADR-0031).

| # | Step | Closes | Wave | Effort | Needs |
|---|---|---|---|---|---|
| 1 | Turn on **CodeQL default setup**, `SECURITY.md` + private vulnerability reporting, and add required status checks to the "Protect main" ruleset | B3, B4, A1 (factory repo) | W2 close | S | User (no REQ) |
| 2 | CI hygiene job set: `pnpm audit --audit-level high` (+ allow-list file), `.github/dependabot.yml` (npm + actions, weekly, grouped), `minimumReleaseAge`, zizmor + actionlint pinned, SBOM (Syft) attached to releases. All already specified in ADR-0068 §6 | B4, B5, A2 | W3 (first lot) | S–M | **REQ** `ci-supply-chain` (no new ADR) |
| 3 | **Untrusted-output boundary** in the kernel prompt builder: tool results, repo files, web pages, CI logs and scan findings wrapped in nonce-tagged "data, not instructions" markers; tests with injection fixtures | B1, B7 | W3 | M | **REQ** (+ short ADR if it changes the prompt contract) |
| 4 | Box: land ADR-0071 spike results with the acceptance checklist (no silent host fallback, proven limits, injection fixtures, final-address pinning check, DNS-driven egress allowlist) | B2, B3, B6 | W3 | M–L | Already in flight (ADR-0071, PR #131/#132); add checklist items to its REQ |
| 5 | **Generated-app security template**: project bootstrap installs gitleaks config + hooks + CI, Dependabot config, CodeQL/Semgrep job, SCA job, security headers/CSP baseline, "synthetic data in staging" rule; stories for apps cite SEC items as acceptance criteria (as ADR-0068 does for the factory) | A1, A2, A3, A6 | W3–W4 | M | **REQ** + ADR "app security baseline" (the app-side twin of ADR-0068) |
| 6 | Kernel gates `sast`, `deps` for generated apps (deterministic, no LLM; failing findings become error-ledger entries and enter the fix loop) | A1, A2 | W4 | M | **REQ** (uses step 5) |
| 7 | Orchestrator/session hygiene: written rule that notes, coord files, PR bodies and findings are data; per-session least privilege; no secret in notes; spend caps per session | B7 | W3 | S | Convention in ADR-0069/0070 style; ADR only if enforced by code |
| 8 | **Staging deploy gates**: `image-scan` (Trivy/Checkov) before deploy, `dast` (ZAP baseline + Nuclei) after, both advisory first | A4, A5 | W5 (with deployment) | M | **REQ**; reuses ADR-0032 |
| 9 | **ARTEX pilot** (manual, no gate): pentest VM recipe, scope file generator, fixture app, measure evidence, false positives, cost; compare with ZAP + Nuclei (+ Strix) | A5 | W4 (after step 5) | M | **REQ** (study + pilot report); needs user OK for each download and Q1–Q3 answers |
| 10 | **Gate `pentest`** on staging; a confirmed hole stops the release; findings → error ledger → fix → retest; owner approval flow for the scans | A5 | W5 | L | **ADR** (pentest gate, AGPL stance, scope contract) + **REQ**; only if pilot meets C1–C7 |
| 11 | Release provenance (Sigstore/SLSA) and signed installer for the box (`curl \| bash` replaced by a versioned, checksummed script) | B4 | W5–W6 | M | **REQ** |
| 12 | Multi-provider: apply the same scan/gate set per provider and Git host (GitLab, Azure DevOps) | all | W6 | M | Folded into the multi-provider requests |

Not in the plan on purpose: a commercial SAST/SCA platform (Snyk, Sonar cloud) — the free local tools above cover the gap; DAST on every story; ARTEX in CI for the factory repo itself (it is a web-app tester).

## 5. Open questions for the user

Asked in French in the session report; kept here in English for the record.

| # | Question | Recommendation |
|---|---|---|
| Q1 | Do you accept the AGPL stance (unmodified, separate VM, API only, nothing copied) for the pilot? | Yes; confirm once with a lawyer if the factory will be sold or hosted for others. |
| Q2 | Which LLM for pentest runs: a capped API key (new secret) or a local model? The subscription login cannot be shared with a third-party tool. | Capped API key with a hard monthly limit for the pilot; try a local model later. |
| Q3 | Pilot hardware: a second Lima VM on the Mac or a small VPS? | A second Lima VM first (free, destroyed after each scan); a VPS only when staging is hosted remotely. |
| Q4 | Do you set the GitHub settings now (CodeQL, `SECURITY.md`, required status checks)? | Yes, 10 minutes, before W3. |
| Q5 | Should `pentest` ever block a release before W6? | Advisory in W5, blocking in W6 after the false-positive rate is known. (Accepted on 2026-12-15, replaced on 2026-12-31: section 6.) |
| Q6 | Must staging always use synthetic data? | Yes, as a hard rule in the app security ADR. |
| Q7 | Evaluate Strix/Shannon and ZAP+Nuclei in the same pilot, to avoid depending on one maintainer? | Yes; the pilot decides which tool(s) become the gate. |

## 6. Owner decisions (2026-12-15)

The owner accepted all seven recommendations of section 5 on 2026-12-15 ("Ok, je valide"). Each answer below is the recommended one, except Q5, which the owner changed on 2026-12-31.

| # | Decision |
|---|---|
| Q1 | AGPL stance accepted for the pilot: unmodified release, separate VM, HTTP API only, nothing copied. Lawyer check if the factory is ever sold or hosted for others. |
| Q2 | Capped API key (hard monthly limit) for the pilot; local model tried later. The subscription login is never shared with a third-party tool. |
| Q3 | Pilot on a second Lima VM on the Mac, destroyed after each scan; a VPS only when staging is hosted remotely. |
| Q4 | GitHub baseline now, before W3: CodeQL, `SECURITY.md` and private vulnerability reporting, required status checks in the "Protect main" ruleset. Done by another session, not by this study. |
| Q5 | Changed on 2026-12-31 ("oui elle bloque la livraison": yes, it blocks the release): from W5 on, a hole that the `pentest` gate confirms stops the release, and the owner cannot accept it ([ADR-0079](../decisions/ADR-0079-no-legacy.md#answers-of-the-user-2026-12-31)). Before: advisory in W5, blocking in W6 once the false-positive rate is known. |
| Q6 | Staging always uses synthetic data and test-mode integrations: a hard rule of the future app security ADR. |
| Q7 | The pilot compares ARTEX, Strix/Shannon and ZAP + Nuclei; the pilot report decides which tool(s) become the gate. |

**Hard condition (owner-confirmed, restates C4):** ARTEX's offensive skills (EDR bypass, Android, reverse engineering, external recon) are **disabled and checked on every start**. If they are not, or the tool cannot enforce it, the run does not start and the integration is a no-go.

Placement in `04-user-needs.md`: UN-19 and P-32 are "decided 2026-12-15"; GitHub baseline now, pilot planned in the wave plan; since 2026-12-31, a confirmed hole stops the release from W5 on. Each download for the pilot still needs the owner's explicit OK (name, source, size).
