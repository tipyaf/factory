# Dependency report

- Data as of `f99e956` (`origin/main`, 2026-12-12), commands run at 2026-12-12T14:06:54Z with pnpm 10.32.1 on Node v26.14.0, from the repository root.
- Commands: `pnpm outdated -r` and `pnpm audit` (read-only). **No dependency and no lockfile was changed.**
- Purpose: a summary of what the dependency tree holds. Data only, no recommendation.

## Outdated packages (`pnpm outdated -r`)

| Package | Current | Latest | Dependents | Major jump |
|---|---|---|---|---|
| typescript (dev) | 6.0.3 | 7.0.2 | @factory/kernel, @factory/spike, factory | **yes** (6 → 7) |
| ai | 7.0.188 | 7.1.5 | @factory/spike | no (minor) |
| ai-sdk-provider-claude-code | 4.4.1 | 4.6.1 | @factory/spike | no (minor) |
| eslint (dev) | 10.16.0 | 10.17.0 | factory | no (minor) |
| typescript-eslint (dev) | 8.74.0 | 8.75.0 | factory | no (minor) |
| @types/node (dev) | 26.6.11 | 26.6.12 | @factory/kernel, @factory/spike, factory | no (patch) |

Up to date (installed at the latest): vitest 5.1.2, yaml 2.9.1, @stryker-mutator/core 10.1.1, @stryker-mutator/vitest-runner 10.1.1, @eslint/js 10.0.1, zod 4.6.7 (checked: `pnpm outdated -r` lists nothing else).

Context, from the repository, not from this report: `ai` and `ai-sdk-provider-claude-code` are the spike's dependencies — [packages/spike](../../packages/spike) is the AI SDK harness kept after [ADR-0046](../decisions/ADR-0046-multi-provider-library-spike.md) was rejected for the MVP ([W1 review](../bootstrap/reviews/W1.md), decision 2). `@stryker-mutator/*` is the mutation toolchain (`pnpm mutation`, per request, ADR-0014).

## Advisories (`pnpm audit`)

**6 vulnerabilities found, severity: 6 moderate.** All six are transitive dependencies of `@stryker-mutator/core@10.1.1` (a dev dependency of the root, the mutation runner); no direct dependency of any workspace package is affected.

| Package (installed) | Path | Advisory | Severity | Vulnerable | Patched |
|---|---|---|---|---|---|
| qs 6.15.1 | `.@stryker-mutator/core@10.1.1 > typed-rest-client@2.3.1 > qs` | [GHSA-q8mj-m7cp-5q26](https://github.com/advisories/GHSA-q8mj-m7cp-5q26) — remotely triggerable DoS: `qs.stringify` crashes with TypeError on null/undefined entries in comma-format arrays when `encodeValuesOnly` is set | moderate | >=6.11.1 <=6.15.1 | >=6.15.2 |
| qs 6.15.1 | same path | [GHSA-x5fp-wj9c-mxmx](https://github.com/advisories/GHSA-x5fp-wj9c-mxmx) — array-limit bypass via bracket-key comma parsing | moderate | >=6.14.2 <=6.15.3 | >=6.16.0 |
| qs 6.15.1 | same path | [GHSA-4mjr-xmp4-gh2g](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g) — Denial of Service via Attacker Controlled isBuffer | moderate | >=2.2.5 <6.16.0 | >=6.16.0 |
| qs 6.15.1 | same path | [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw) — `qs.stringify` with arrayFormat 'comma' throws an uncaught TypeError on array elements carrying a non-callable own toString (DoS) | moderate | >=6.7.0 <=6.16.0 | >=6.16.1 |
| minimatch 10.2.6 | `.@stryker-mutator/core@10.1.1 > minimatch` | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) — potential denial of service via globparts amplification | moderate | >=7.0.0 <11.0.1 | >=11.0.1 |
| minimatch 10.2.6 | same path | [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) — `minimatch.escape()` output matches more or less than the literal input | moderate | >=7.4.0 <=11.0.7 | >=11.0.8 |

Installed versions checked with `pnpm ls qs -r --depth 3` (qs@6.15.1 under typed-rest-client@2.3.1) and `pnpm ls minimatch -r --depth 2` (minimatch@10.2.6 under @stryker-mutator/core@10.1.1; a newer minimatch@11.0.10 sits deeper in the tree, outside the vulnerable paths the audit reports).

## Limits

- `pnpm audit` reports what the registry database holds at the run time above; a newer advisory may exist tomorrow.
- The audit does not judge exploitability in this repository: the affected packages sit in the mutation toolchain's dependencies (`qs` via `typed-rest-client`, `minimatch` via the runner's globbing), which run on the developer machine against local files. This note states where they sit; it does not conclude anything about risk.
- `pnpm outdated -r` compares the lockfile's resolved versions with the registry's latest at the run time.

## Appendix: commands

Run from the repository root at `f99e956` (Node 26 per `.nvmrc`, pnpm 10):

```bash
pnpm outdated -r
pnpm audit
pnpm audit --json   # same data, machine-readable
pnpm ls qs -r --depth 3
pnpm ls minimatch -r --depth 2
pnpm --version && node --version && date -u +%Y-%m-%dT%H:%M:%SZ
```