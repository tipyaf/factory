# CI run durations

- Data as of `b0b8381` (`origin/main`, 2026-12-12).
- Source: `gh run list` and `gh run view` against `tipyaf/factory`, read-only, queried 2026-12-12; the list returned **136 runs** — the repository's CI history up to the query — and every one had `status: completed`. All 136 are the single `CI` workflow. Events: 78 `pull_request`, 58 `push`; conclusions: 101 `success`, 35 `cancelled`. Branch prefixes: `fx/` 13, `claude/` 11, `local/` 45, `other` 67.
- Duration definition: `updatedAt - startedAt`, in **seconds**. `gh run list` exposes no `durationMs`, so the figure is computed from the run timestamps; for every run `startedAt == createdAt`, so this equals `updatedAt - createdAt`. It is the run's wall-clock time from creation to completion/cancellation, and it includes any time the run waited for a runner before its job started (see The 10 slowest runs).
- Branch prefix: `fx/`, `claude/`, `local/` kept as-is; every other branch (`main`, `fix/*`, `chore/*`) is grouped as `other`.
- Method: every figure comes from the commands in the [appendix](#appendix--commands). Median and p90 use linear interpolation. Node scripts were kept in `/tmp`, not committed. This document reports data; it recommends nothing.

## Duration by branch prefix and conclusion

### By branch prefix

| Branch prefix | Runs | Median (s) | p90 (s) | Max (s) |
|---|---|---|---|---|
| `fx/` | 13 | 340 | 484.4 | 530 |
| `claude/` | 11 | 395 | 619 | 640 |
| `local/` | 45 | 447 | 621.2 | 716 |
| `other` | 67 | 305 | 578.8 | 917 |

### By conclusion

| Conclusion | Runs | Median (s) | p90 (s) | Max (s) |
|---|---|---|---|---|
| success | 101 | 428 | 614 | 917 |
| cancelled | 35 | 122 | 431 | 626 |

### Branch prefix by conclusion

| Branch prefix | Conclusion | Runs | Median (s) | p90 (s) | Max (s) |
|---|---|---|---|---|---|
| `fx/` | success | 13 | 340 | 484.4 | 530 |
| `fx/` | cancelled | 0 | – | – | – |
| `claude/` | success | 10 | 398.5 | 621.1 | 640 |
| `claude/` | cancelled | 1 | 283 | 283 | 283 |
| `local/` | success | 35 | 475 | 627.6 | 716 |
| `local/` | cancelled | 10 | 261.5 | 413.5 | 445 |
| `other` | success | 43 | 373 | 581.6 | 917 |
| `other` | cancelled | 24 | 10.5 | 463.8 | 626 |

### What `other` contains

| Branch (grouped as `other`) | Runs | Median (s) | p90 (s) | Max (s) |
|---|---|---|---|---|
| `chore/ci-workflow` | 1 | 117 | 117 | 117 |
| `fix/engine-absolute-permission-rules` | 2 | 154 | 179.6 | 186 |
| `fix/red-gate-lint-tests` | 1 | 158 | 158 | 158 |
| `fix/review-round-dispute` | 1 | 321 | 321 | 321 |
| `fix/review-round-resume` | 1 | 296 | 296 | 296 |
| `fix/review-round-tests` | 1 | 373 | 373 | 373 |
| `fix/review-test-gap` | 1 | 337 | 337 | 337 |
| `fix/test-lint-dispute` | 1 | 459 | 459 | 459 |
| `main` | 58 | 311.5 | 588.7 | 917 |

## Every run

All 136 runs, oldest first; duration in seconds.

| Run | Event | Branch | Prefix | Conclusion | Duration (s) |
|---|---|---|---|---|---|
| [47836420675](https://github.com/tipyaf/factory/actions/runs/47836420675) | pull_request | `chore/ci-workflow` | other | success | 117 |
| [47837008800](https://github.com/tipyaf/factory/actions/runs/47837008800) | push | `main` | other | success | 149 |
| [47845185146](https://github.com/tipyaf/factory/actions/runs/47845185146) | pull_request | `fx/REQ-006/integration` | `fx/` | success | 142 |
| [47897830171](https://github.com/tipyaf/factory/actions/runs/47897830171) | push | `main` | other | success | 172 |
| [47904001514](https://github.com/tipyaf/factory/actions/runs/47904001514) | pull_request | `fix/engine-absolute-permission-rules` | other | cancelled | 122 |
| [47904404875](https://github.com/tipyaf/factory/actions/runs/47904404875) | push | `main` | other | success | 206 |
| [47904457196](https://github.com/tipyaf/factory/actions/runs/47904457196) | pull_request | `fix/engine-absolute-permission-rules` | other | success | 186 |
| [47905188988](https://github.com/tipyaf/factory/actions/runs/47905188988) | pull_request | `fx/REQ-014/integration` | `fx/` | success | 194 |
| [47909957064](https://github.com/tipyaf/factory/actions/runs/47909957064) | push | `main` | other | success | 140 |
| [47913523560](https://github.com/tipyaf/factory/actions/runs/47913523560) | pull_request | `fx/REQ-007/integration` | `fx/` | success | 162 |
| [47914760831](https://github.com/tipyaf/factory/actions/runs/47914760831) | push | `main` | other | success | 210 |
| [48023463328](https://github.com/tipyaf/factory/actions/runs/48023463328) | pull_request | `fix/red-gate-lint-tests` | other | success | 158 |
| [48026402394](https://github.com/tipyaf/factory/actions/runs/48026402394) | push | `main` | other | success | 152 |
| [48028891321](https://github.com/tipyaf/factory/actions/runs/48028891321) | pull_request | `fx/REQ-008/integration` | `fx/` | success | 241 |
| [48029662095](https://github.com/tipyaf/factory/actions/runs/48029662095) | push | `main` | other | success | 161 |
| [48039696719](https://github.com/tipyaf/factory/actions/runs/48039696719) | pull_request | `fx/REQ-009/integration` | `fx/` | success | 203 |
| [48040296528](https://github.com/tipyaf/factory/actions/runs/48040296528) | push | `main` | other | success | 209 |
| [48084050069](https://github.com/tipyaf/factory/actions/runs/48084050069) | pull_request | `fx/REQ-011/integration` | `fx/` | success | 340 |
| [48085246729](https://github.com/tipyaf/factory/actions/runs/48085246729) | push | `main` | other | success | 267 |
| [48090636034](https://github.com/tipyaf/factory/actions/runs/48090636034) | pull_request | `claude/fix-review-replay-84d2f2` | `claude/` | cancelled | 283 |
| [48091550800](https://github.com/tipyaf/factory/actions/runs/48091550800) | pull_request | `claude/fix-review-replay-84d2f2` | `claude/` | success | 361 |
| [48092866654](https://github.com/tipyaf/factory/actions/runs/48092866654) | push | `main` | other | success | 261 |
| [48102354420](https://github.com/tipyaf/factory/actions/runs/48102354420) | pull_request | `fix/review-test-gap` | other | success | 337 |
| [48103578978](https://github.com/tipyaf/factory/actions/runs/48103578978) | push | `main` | other | success | 368 |
| [48143181584](https://github.com/tipyaf/factory/actions/runs/48143181584) | pull_request | `fix/review-round-tests` | other | success | 373 |
| [48144510378](https://github.com/tipyaf/factory/actions/runs/48144510378) | push | `main` | other | success | 245 |
| [48194872097](https://github.com/tipyaf/factory/actions/runs/48194872097) | pull_request | `fix/review-round-resume` | other | success | 296 |
| [48195673976](https://github.com/tipyaf/factory/actions/runs/48195673976) | push | `main` | other | success | 318 |
| [48198021715](https://github.com/tipyaf/factory/actions/runs/48198021715) | pull_request | `fx/REQ-012/integration` | `fx/` | success | 310 |
| [48198861423](https://github.com/tipyaf/factory/actions/runs/48198861423) | push | `main` | other | success | 340 |
| [48263985348](https://github.com/tipyaf/factory/actions/runs/48263985348) | pull_request | `fix/test-lint-dispute` | other | success | 459 |
| [48265296770](https://github.com/tipyaf/factory/actions/runs/48265296770) | push | `main` | other | success | 466 |
| [48269392697](https://github.com/tipyaf/factory/actions/runs/48269392697) | pull_request | `fx/REQ-013/integration` | `fx/` | success | 498 |
| [48270890075](https://github.com/tipyaf/factory/actions/runs/48270890075) | push | `main` | other | success | 382 |
| [48282162402](https://github.com/tipyaf/factory/actions/runs/48282162402) | pull_request | `claude/w1-review-cc7068` | `claude/` | success | 374 |
| [48291705225](https://github.com/tipyaf/factory/actions/runs/48291705225) | pull_request | `claude/w1-review-cc7068` | `claude/` | success | 329 |
| [48292731824](https://github.com/tipyaf/factory/actions/runs/48292731824) | push | `main` | other | success | 346 |
| [48326202795](https://github.com/tipyaf/factory/actions/runs/48326202795) | pull_request | `claude/lot-2-0-specs-3417ed` | `claude/` | success | 390 |
| [48327677432](https://github.com/tipyaf/factory/actions/runs/48327677432) | push | `main` | other | success | 490 |
| [48330036835](https://github.com/tipyaf/factory/actions/runs/48330036835) | pull_request | `claude/lot-2-0-tests-kind` | `claude/` | success | 487 |
| [48331811566](https://github.com/tipyaf/factory/actions/runs/48331811566) | push | `main` | other | success | 498 |
| [48749060932](https://github.com/tipyaf/factory/actions/runs/48749060932) | pull_request | `fix/review-round-dispute` | other | success | 321 |
| [48749919232](https://github.com/tipyaf/factory/actions/runs/48749919232) | push | `main` | other | success | 409 |
| [48873695697](https://github.com/tipyaf/factory/actions/runs/48873695697) | pull_request | `fx/REQ-015/integration` | `fx/` | success | 406 |
| [48874939101](https://github.com/tipyaf/factory/actions/runs/48874939101) | push | `main` | other | success | 397 |
| [48915015096](https://github.com/tipyaf/factory/actions/runs/48915015096) | pull_request | `claude/docs-readme-status-5f67f5` | `claude/` | success | 402 |
| [48916152087](https://github.com/tipyaf/factory/actions/runs/48916152087) | pull_request | `claude/adr-0067-hotfix-lane` | `claude/` | success | 395 |
| [48928627260](https://github.com/tipyaf/factory/actions/runs/48928627260) | push | `main` | other | success | 583 |
| [48934745071](https://github.com/tipyaf/factory/actions/runs/48934745071) | pull_request | `fx/REQ-016/integration` | `fx/` | success | 428 |
| [48954029675](https://github.com/tipyaf/factory/actions/runs/48954029675) | push | `main` | other | success | 602 |
| [48954250910](https://github.com/tipyaf/factory/actions/runs/48954250910) | pull_request | `claude/adr-0067-hotfix-lane` | `claude/` | success | 640 |
| [48955231844](https://github.com/tipyaf/factory/actions/runs/48955231844) | push | `main` | other | success | 468 |
| [48955739225](https://github.com/tipyaf/factory/actions/runs/48955739225) | pull_request | `fx/REQ-017/integration` | `fx/` | success | 430 |
| [48957048436](https://github.com/tipyaf/factory/actions/runs/48957048436) | push | `main` | other | success | 614 |
| [48975827202](https://github.com/tipyaf/factory/actions/runs/48975827202) | pull_request | `claude/mutation-debt-specs-c260bb` | `claude/` | success | 619 |
| [48976842467](https://github.com/tipyaf/factory/actions/runs/48976842467) | push | `main` | other | success | 472 |
| [48978363689](https://github.com/tipyaf/factory/actions/runs/48978363689) | pull_request | `fx/REQ-018/integration` | `fx/` | success | 530 |
| [48978624545](https://github.com/tipyaf/factory/actions/runs/48978624545) | pull_request | `local/w2-findings` | `local/` | cancelled | 322 |
| [48979104570](https://github.com/tipyaf/factory/actions/runs/48979104570) | pull_request | `local/w2-findings` | `local/` | success | 443 |
| [48979239047](https://github.com/tipyaf/factory/actions/runs/48979239047) | push | `main` | other | success | 576 |
| [48979821200](https://github.com/tipyaf/factory/actions/runs/48979821200) | pull_request | `local/w2-findings` | `local/` | success | 427 |
| [48980370794](https://github.com/tipyaf/factory/actions/runs/48980370794) | pull_request | `local/run-costs` | `local/` | success | 624 |
| [48980504544](https://github.com/tipyaf/factory/actions/runs/48980504544) | pull_request | `fx/REQ-019/integration` | `fx/` | success | 383 |
| [48980510308](https://github.com/tipyaf/factory/actions/runs/48980510308) | pull_request | `local/stuck-data` | `local/` | success | 630 |
| [48980559184](https://github.com/tipyaf/factory/actions/runs/48980559184) | push | `main` | other | cancelled | 398 |
| [48980645879](https://github.com/tipyaf/factory/actions/runs/48980645879) | pull_request | `local/docs-links` | `local/` | success | 418 |
| [48981153463](https://github.com/tipyaf/factory/actions/runs/48981153463) | push | `main` | other | success | 514 |
| [48982173381](https://github.com/tipyaf/factory/actions/runs/48982173381) | push | `main` | other | cancelled | 7 |
| [48982179305](https://github.com/tipyaf/factory/actions/runs/48982179305) | push | `main` | other | cancelled | 14 |
| [48982184008](https://github.com/tipyaf/factory/actions/runs/48982184008) | push | `main` | other | success | 456 |
| [48982304407](https://github.com/tipyaf/factory/actions/runs/48982304407) | pull_request | `local/run-costs` | `local/` | success | 426 |
| [48982465863](https://github.com/tipyaf/factory/actions/runs/48982465863) | pull_request | `local/stuck-data` | `local/` | success | 476 |
| [48982714614](https://github.com/tipyaf/factory/actions/runs/48982714614) | pull_request | `local/tests-without-ac` | `local/` | success | 716 |
| [48982779470](https://github.com/tipyaf/factory/actions/runs/48982779470) | pull_request | `local/readme-status` | `local/` | success | 617 |
| [48983205320](https://github.com/tipyaf/factory/actions/runs/48983205320) | pull_request | `local/review-baseline` | `local/` | success | 478 |
| [48983447983](https://github.com/tipyaf/factory/actions/runs/48983447983) | pull_request | `local/loop-map` | `local/` | success | 568 |
| [48983582175](https://github.com/tipyaf/factory/actions/runs/48983582175) | pull_request | `local/deps-report` | `local/` | success | 448 |
| [48983785450](https://github.com/tipyaf/factory/actions/runs/48983785450) | pull_request | `local/test-durations` | `local/` | success | 462 |
| [48987785082](https://github.com/tipyaf/factory/actions/runs/48987785082) | push | `main` | other | cancelled | 7 |
| [48987793659](https://github.com/tipyaf/factory/actions/runs/48987793659) | push | `main` | other | cancelled | 5 |
| [48987799973](https://github.com/tipyaf/factory/actions/runs/48987799973) | push | `main` | other | cancelled | 6 |
| [48987806522](https://github.com/tipyaf/factory/actions/runs/48987806522) | push | `main` | other | cancelled | 5 |
| [48987812371](https://github.com/tipyaf/factory/actions/runs/48987812371) | push | `main` | other | cancelled | 305 |
| [48987818430](https://github.com/tipyaf/factory/actions/runs/48987818430) | push | `main` | other | cancelled | 6 |
| [48987825134](https://github.com/tipyaf/factory/actions/runs/48987825134) | push | `main` | other | success | 693 |
| [48987985869](https://github.com/tipyaf/factory/actions/runs/48987985869) | pull_request | `local/stuck-data` | `local/` | success | 592 |
| [48989233681](https://github.com/tipyaf/factory/actions/runs/48989233681) | push | `main` | other | success | 470 |
| [49005810226](https://github.com/tipyaf/factory/actions/runs/49005810226) | pull_request | `claude/w2-specs-81fb42` | `claude/` | success | 535 |
| [49005986639](https://github.com/tipyaf/factory/actions/runs/49005986639) | pull_request | `local/w1-findings-count` | `local/` | success | 427 |
| [49006748612](https://github.com/tipyaf/factory/actions/runs/49006748612) | push | `main` | other | cancelled | 305 |
| [49006754488](https://github.com/tipyaf/factory/actions/runs/49006754488) | push | `main` | other | cancelled | 626 |
| [49006791574](https://github.com/tipyaf/factory/actions/runs/49006791574) | pull_request | `local/cli-cache-ttl` | `local/` | success | 407 |
| [49006934602](https://github.com/tipyaf/factory/actions/runs/49006934602) | pull_request | `local/fx-reference` | `local/` | success | 380 |
| [49007091446](https://github.com/tipyaf/factory/actions/runs/49007091446) | pull_request | `local/w2-plan-figures` | `local/` | success | 446 |
| [49007800703](https://github.com/tipyaf/factory/actions/runs/49007800703) | push | `main` | other | cancelled | 4 |
| [49007806721](https://github.com/tipyaf/factory/actions/runs/49007806721) | push | `main` | other | cancelled | 99 |
| [49007917365](https://github.com/tipyaf/factory/actions/runs/49007917365) | pull_request | `local/docs-index` | `local/` | success | 447 |
| [49007950656](https://github.com/tipyaf/factory/actions/runs/49007950656) | push | `main` | other | cancelled | 492 |
| [49008263622](https://github.com/tipyaf/factory/actions/runs/49008263622) | pull_request | `local/request-target-map` | `local/` | success | 462 |
| [49008503402](https://github.com/tipyaf/factory/actions/runs/49008503402) | pull_request | `local/specs-stage-map` | `local/` | cancelled | 212 |
| [49008738493](https://github.com/tipyaf/factory/actions/runs/49008738493) | pull_request | `local/design-dossier-sources` | `local/` | success | 483 |
| [49008757830](https://github.com/tipyaf/factory/actions/runs/49008757830) | push | `main` | other | cancelled | 244 |
| [49008841119](https://github.com/tipyaf/factory/actions/runs/49008841119) | pull_request | `local/specs-stage-map` | `local/` | success | 492 |
| [49008906719](https://github.com/tipyaf/factory/actions/runs/49008906719) | pull_request | `local/scheduler-sources` | `local/` | cancelled | 85 |
| [49009024402](https://github.com/tipyaf/factory/actions/runs/49009024402) | pull_request | `local/scheduler-sources` | `local/` | cancelled | 445 |
| [49009135404](https://github.com/tipyaf/factory/actions/runs/49009135404) | pull_request | `local/arch-breakdown-sources` | `local/` | success | 494 |
| [49009153374](https://github.com/tipyaf/factory/actions/runs/49009153374) | push | `main` | other | cancelled | 347 |
| [49009639290](https://github.com/tipyaf/factory/actions/runs/49009639290) | pull_request | `local/acceptance-sources` | `local/` | cancelled | 237 |
| [49009730425](https://github.com/tipyaf/factory/actions/runs/49009730425) | push | `main` | other | cancelled | 4 |
| [49009735807](https://github.com/tipyaf/factory/actions/runs/49009735807) | push | `main` | other | success | 514 |
| [49009770870](https://github.com/tipyaf/factory/actions/runs/49009770870) | pull_request | `local/scheduler-sources` | `local/` | success | 527 |
| [49010018615](https://github.com/tipyaf/factory/actions/runs/49010018615) | pull_request | `local/acceptance-sources` | `local/` | success | 523 |
| [49010095254](https://github.com/tipyaf/factory/actions/runs/49010095254) | pull_request | `local/w1-anchor` | `local/` | cancelled | 286 |
| [49010290199](https://github.com/tipyaf/factory/actions/runs/49010290199) | pull_request | `local/lot-2-4-scope` | `local/` | cancelled | 87 |
| [49010426745](https://github.com/tipyaf/factory/actions/runs/49010426745) | pull_request | `local/lot-2-4-scope` | `local/` | cancelled | 410 |
| [49010572594](https://github.com/tipyaf/factory/actions/runs/49010572594) | pull_request | `local/w1-anchor` | `local/` | success | 458 |
| [49010721918](https://github.com/tipyaf/factory/actions/runs/49010721918) | pull_request | `local/stuck-sources` | `local/` | success | 422 |
| [49010749283](https://github.com/tipyaf/factory/actions/runs/49010749283) | push | `main` | other | success | 427 |
| [49010764694](https://github.com/tipyaf/factory/actions/runs/49010764694) | pull_request | `local/arch-breakdown-sources` | `local/` | success | 432 |
| [49011015892](https://github.com/tipyaf/factory/actions/runs/49011015892) | pull_request | `local/config-reference` | `local/` | success | 432 |
| [49011107353](https://github.com/tipyaf/factory/actions/runs/49011107353) | pull_request | `local/lot-2-4-scope` | `local/` | success | 645 |
| [49011455655](https://github.com/tipyaf/factory/actions/runs/49011455655) | pull_request | `local/glossary-check` | `local/` | cancelled | 38 |
| [49011511322](https://github.com/tipyaf/factory/actions/runs/49011511322) | pull_request | `local/glossary-check` | `local/` | cancelled | 382 |
| [49011590209](https://github.com/tipyaf/factory/actions/runs/49011590209) | push | `main` | other | cancelled | 612 |
| [49011665093](https://github.com/tipyaf/factory/actions/runs/49011665093) | pull_request | `local/acceptance-sources` | `local/` | success | 546 |
| [49012136931](https://github.com/tipyaf/factory/actions/runs/49012136931) | pull_request | `local/glossary-check` | `local/` | success | 648 |
| [49012234533](https://github.com/tipyaf/factory/actions/runs/49012234533) | pull_request | `local/adr-map` | `local/` | success | 418 |
| [49012625109](https://github.com/tipyaf/factory/actions/runs/49012625109) | push | `main` | other | cancelled | 4 |
| [49012630205](https://github.com/tipyaf/factory/actions/runs/49012630205) | push | `main` | other | cancelled | 4 |
| [49012635715](https://github.com/tipyaf/factory/actions/runs/49012635715) | push | `main` | other | cancelled | 6 |
| [49012641486](https://github.com/tipyaf/factory/actions/runs/49012641486) | push | `main` | other | cancelled | 6 |
| [49012647479](https://github.com/tipyaf/factory/actions/runs/49012647479) | push | `main` | other | success | 421 |
| [49013508271](https://github.com/tipyaf/factory/actions/runs/49013508271) | pull_request | `local/glossary-check` | `local/` | success | 484 |
| [49013677033](https://github.com/tipyaf/factory/actions/runs/49013677033) | pull_request | `local/adr-map` | `local/` | success | 475 |
| [49014642752](https://github.com/tipyaf/factory/actions/runs/49014642752) | push | `main` | other | cancelled | 304 |
| [49014648724](https://github.com/tipyaf/factory/actions/runs/49014648724) | push | `main` | other | success | 917 |

## Cancelled runs

Rule used: a cancelled run is classified **concurrency** when a newer run of the same workflow on the same branch existed whose [createdAt, updatedAt] interval overlapped the cancelled run's; **other** when none did; **unclear** where the timestamps cannot tell. The CI workflow sets `concurrency.group: ci-${{ github.ref }}` with `cancel-in-progress: true` ([ci.yml](../../.github/workflows/ci.yml), lines 14-16), so a newer run on the same ref cancels an in-progress or queued older run.

Result: **35 concurrency, 0 other, 0 unclear.** "Cancel lag" is the seconds between the earliest newer overlapping same-branch run's `createdAt` and the cancelled run's `updatedAt`.

| Run | Event | Branch | Run duration (s) | Cancel lag after newer run created (s) | Classification |
|---|---|---|---|---|---|
| [47904001514](https://github.com/tipyaf/factory/actions/runs/47904001514) | pull_request | `fix/engine-absolute-permission-rules` | 122 | 5 | concurrency — newer run(s) on same branch: [47904457196](https://github.com/tipyaf/factory/actions/runs/47904457196) |
| [48090636034](https://github.com/tipyaf/factory/actions/runs/48090636034) | pull_request | `claude/fix-review-replay-84d2f2` | 283 | 19 | concurrency — newer run(s) on same branch: [48091550800](https://github.com/tipyaf/factory/actions/runs/48091550800) |
| [48978624545](https://github.com/tipyaf/factory/actions/runs/48978624545) | pull_request | `local/w2-findings` | 322 | 18 | concurrency — newer run(s) on same branch: [48979104570](https://github.com/tipyaf/factory/actions/runs/48979104570) |
| [48980559184](https://github.com/tipyaf/factory/actions/runs/48980559184) | push | `main` | 398 | 18 | concurrency — newer run(s) on same branch: [48981153463](https://github.com/tipyaf/factory/actions/runs/48981153463) |
| [48982173381](https://github.com/tipyaf/factory/actions/runs/48982173381) | push | `main` | 7 | 3 | concurrency — newer run(s) on same branch: [48982179305](https://github.com/tipyaf/factory/actions/runs/48982179305) |
| [48982179305](https://github.com/tipyaf/factory/actions/runs/48982179305) | push | `main` | 14 | 11 | concurrency — newer run(s) on same branch: [48982184008](https://github.com/tipyaf/factory/actions/runs/48982184008) |
| [48987785082](https://github.com/tipyaf/factory/actions/runs/48987785082) | push | `main` | 7 | 2 | concurrency — newer run(s) on same branch: [48987793659](https://github.com/tipyaf/factory/actions/runs/48987793659) |
| [48987793659](https://github.com/tipyaf/factory/actions/runs/48987793659) | push | `main` | 5 | 2 | concurrency — newer run(s) on same branch: [48987799973](https://github.com/tipyaf/factory/actions/runs/48987799973) |
| [48987799973](https://github.com/tipyaf/factory/actions/runs/48987799973) | push | `main` | 6 | 2 | concurrency — newer run(s) on same branch: [48987806522](https://github.com/tipyaf/factory/actions/runs/48987806522) |
| [48987806522](https://github.com/tipyaf/factory/actions/runs/48987806522) | push | `main` | 5 | 1 | concurrency — newer run(s) on same branch: [48987812371](https://github.com/tipyaf/factory/actions/runs/48987812371) |
| [48987812371](https://github.com/tipyaf/factory/actions/runs/48987812371) | push | `main` | 305 | 302 | concurrency — newer run(s) on same branch: [48987825134](https://github.com/tipyaf/factory/actions/runs/48987825134), [48987818430](https://github.com/tipyaf/factory/actions/runs/48987818430) |
| [48987818430](https://github.com/tipyaf/factory/actions/runs/48987818430) | push | `main` | 6 | 2 | concurrency — newer run(s) on same branch: [48987825134](https://github.com/tipyaf/factory/actions/runs/48987825134) |
| [49006748612](https://github.com/tipyaf/factory/actions/runs/49006748612) | push | `main` | 305 | 302 | concurrency — newer run(s) on same branch: [49006754488](https://github.com/tipyaf/factory/actions/runs/49006754488) |
| [49006754488](https://github.com/tipyaf/factory/actions/runs/49006754488) | push | `main` | 626 | 18 | concurrency — newer run(s) on same branch: [49007806721](https://github.com/tipyaf/factory/actions/runs/49007806721), [49007800703](https://github.com/tipyaf/factory/actions/runs/49007800703) |
| [49007800703](https://github.com/tipyaf/factory/actions/runs/49007800703) | push | `main` | 4 | 1 | concurrency — newer run(s) on same branch: [49007806721](https://github.com/tipyaf/factory/actions/runs/49007806721) |
| [49007806721](https://github.com/tipyaf/factory/actions/runs/49007806721) | push | `main` | 99 | 16 | concurrency — newer run(s) on same branch: [49007950656](https://github.com/tipyaf/factory/actions/runs/49007950656) |
| [49007950656](https://github.com/tipyaf/factory/actions/runs/49007950656) | push | `main` | 492 | 18 | concurrency — newer run(s) on same branch: [49008757830](https://github.com/tipyaf/factory/actions/runs/49008757830) |
| [49008503402](https://github.com/tipyaf/factory/actions/runs/49008503402) | pull_request | `local/specs-stage-map` | 212 | 17 | concurrency — newer run(s) on same branch: [49008841119](https://github.com/tipyaf/factory/actions/runs/49008841119) |
| [49008757830](https://github.com/tipyaf/factory/actions/runs/49008757830) | push | `main` | 244 | 16 | concurrency — newer run(s) on same branch: [49009153374](https://github.com/tipyaf/factory/actions/runs/49009153374) |
| [49008906719](https://github.com/tipyaf/factory/actions/runs/49008906719) | pull_request | `local/scheduler-sources` | 85 | 17 | concurrency — newer run(s) on same branch: [49009024402](https://github.com/tipyaf/factory/actions/runs/49009024402) |
| [49009024402](https://github.com/tipyaf/factory/actions/runs/49009024402) | pull_request | `local/scheduler-sources` | 445 | 16 | concurrency — newer run(s) on same branch: [49009770870](https://github.com/tipyaf/factory/actions/runs/49009770870) |
| [49009153374](https://github.com/tipyaf/factory/actions/runs/49009153374) | push | `main` | 347 | 17 | concurrency — newer run(s) on same branch: [49009735807](https://github.com/tipyaf/factory/actions/runs/49009735807), [49009730425](https://github.com/tipyaf/factory/actions/runs/49009730425) |
| [49009639290](https://github.com/tipyaf/factory/actions/runs/49009639290) | pull_request | `local/acceptance-sources` | 237 | 18 | concurrency — newer run(s) on same branch: [49010018615](https://github.com/tipyaf/factory/actions/runs/49010018615) |
| [49009730425](https://github.com/tipyaf/factory/actions/runs/49009730425) | push | `main` | 4 | 1 | concurrency — newer run(s) on same branch: [49009735807](https://github.com/tipyaf/factory/actions/runs/49009735807) |
| [49010095254](https://github.com/tipyaf/factory/actions/runs/49010095254) | pull_request | `local/w1-anchor` | 286 | 17 | concurrency — newer run(s) on same branch: [49010572594](https://github.com/tipyaf/factory/actions/runs/49010572594) |
| [49010290199](https://github.com/tipyaf/factory/actions/runs/49010290199) | pull_request | `local/lot-2-4-scope` | 87 | 18 | concurrency — newer run(s) on same branch: [49010426745](https://github.com/tipyaf/factory/actions/runs/49010426745) |
| [49010426745](https://github.com/tipyaf/factory/actions/runs/49010426745) | pull_request | `local/lot-2-4-scope` | 410 | 17 | concurrency — newer run(s) on same branch: [49011107353](https://github.com/tipyaf/factory/actions/runs/49011107353) |
| [49011455655](https://github.com/tipyaf/factory/actions/runs/49011455655) | pull_request | `local/glossary-check` | 38 | 5 | concurrency — newer run(s) on same branch: [49011511322](https://github.com/tipyaf/factory/actions/runs/49011511322) |
| [49011511322](https://github.com/tipyaf/factory/actions/runs/49011511322) | pull_request | `local/glossary-check` | 382 | 18 | concurrency — newer run(s) on same branch: [49012136931](https://github.com/tipyaf/factory/actions/runs/49012136931) |
| [49011590209](https://github.com/tipyaf/factory/actions/runs/49011590209) | push | `main` | 612 | 6 | concurrency — newer run(s) on same branch: [49012630205](https://github.com/tipyaf/factory/actions/runs/49012630205), [49012625109](https://github.com/tipyaf/factory/actions/runs/49012625109) |
| [49012625109](https://github.com/tipyaf/factory/actions/runs/49012625109) | push | `main` | 4 | 1 | concurrency — newer run(s) on same branch: [49012630205](https://github.com/tipyaf/factory/actions/runs/49012630205) |
| [49012630205](https://github.com/tipyaf/factory/actions/runs/49012630205) | push | `main` | 4 | 1 | concurrency — newer run(s) on same branch: [49012635715](https://github.com/tipyaf/factory/actions/runs/49012635715) |
| [49012635715](https://github.com/tipyaf/factory/actions/runs/49012635715) | push | `main` | 6 | 3 | concurrency — newer run(s) on same branch: [49012641486](https://github.com/tipyaf/factory/actions/runs/49012641486) |
| [49012641486](https://github.com/tipyaf/factory/actions/runs/49012641486) | push | `main` | 6 | 2 | concurrency — newer run(s) on same branch: [49012647479](https://github.com/tipyaf/factory/actions/runs/49012647479) |
| [49014642752](https://github.com/tipyaf/factory/actions/runs/49014642752) | push | `main` | 304 | 301 | concurrency — newer run(s) on same branch: [49014648724](https://github.com/tipyaf/factory/actions/runs/49014648724) |

- 32 of the 35 were cancelled 1-19 seconds after the newer run was created.
- 4 were cancelled while still queued — their job never started: `48987818430`, `49007800703`, `49009730425`, `49012625109`.
- 3 were cancelled 301-302 seconds after the newer run was created: `48987812371`, `49006748612`, `49014642752`. In each, the newer same-branch run was created within ~1 second of the cancelled run's job starting; the cancelled job then ran exactly 300 seconds and was cancelled, and the newer run's job started ~3 seconds after that cancellation. The timestamps do not show why the cancellation took ~5 minutes to land in these three; they do show it coincides with the newer run starting.

## The 10 slowest runs

Job-step durations in seconds, from `gh run view <id> --json jobs`. "Queue" is `job.startedAt - run.createdAt`; "Job" is `job.completedAt - job.startedAt`; the post-job steps (14-17) are summed in the last column.

| Run | Event | Branch | Conclusion | Run (s) | Queue (s) | Job (s) | Setup | Checkout | pnpm setup | Node setup | install | lint | typecheck | test | post (14–17) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| [49014648724](https://github.com/tipyaf/factory/actions/runs/49014648724) | push | `main` | success | 917 | 303 | 613 | 1 | 1 | 4 | 8 | 1 | 13 | 5 | 576 | 0 |
| [48982714614](https://github.com/tipyaf/factory/actions/runs/48982714614) | pull_request | `local/tests-without-ac` | success | 716 | 3 | 713 | 2 | 2 | 5 | 10 | 2 | 18 | 7 | 662 | 0 |
| [48987825134](https://github.com/tipyaf/factory/actions/runs/48987825134) | push | `main` | success | 693 | 300 | 392 | 1 | 1 | 2 | 6 | 1 | 9 | 3 | 367 | 0 |
| [49012136931](https://github.com/tipyaf/factory/actions/runs/49012136931) | pull_request | `local/glossary-check` | success | 648 | 20 | 628 | 1 | 2 | 5 | 8 | 1 | 13 | 5 | 588 | 1 |
| [49011107353](https://github.com/tipyaf/factory/actions/runs/49011107353) | pull_request | `local/lot-2-4-scope` | success | 645 | 19 | 626 | 2 | 1 | 4 | 8 | 1 | 14 | 6 | 586 | 0 |
| [48954250910](https://github.com/tipyaf/factory/actions/runs/48954250910) | pull_request | `claude/adr-0067-hotfix-lane` | success | 640 | 3 | 637 | 1 | 1 | 5 | 7 | 1 | 15 | 5 | 598 | 1 |
| [48980510308](https://github.com/tipyaf/factory/actions/runs/48980510308) | pull_request | `local/stuck-data` | success | 630 | 2 | 628 | 1 | 1 | 4 | 7 | 1 | 14 | 5 | 591 | 1 |
| [49006754488](https://github.com/tipyaf/factory/actions/runs/49006754488) | push | `main` | cancelled | 626 | 304 | 321 | 1 | 1 | 3 | 8 | 2 | 10 | 4 | 287 | 1 |
| [48980370794](https://github.com/tipyaf/factory/actions/runs/48980370794) | pull_request | `local/run-costs` | success | 624 | 3 | 621 | 2 | 1 | 4 | 9 | 2 | 14 | 5 | 579 | 1 |
| [48975827202](https://github.com/tipyaf/factory/actions/runs/48975827202) | pull_request | `claude/mutation-debt-specs-c260bb` | success | 619 | 4 | 615 | 2 | 1 | 5 | 9 | 1 | 13 | 5 | 574 | 1 |

- `pnpm test` dominates every one of the ten (287-662 s); `pnpm lint` (9-18 s), `pnpm typecheck` (3-7 s) and `pnpm install` (1-2 s) are small.
- Three of the ten waited ~300 s for a runner before their job started (`49014648724` 303 s, `48987825134` 300 s, `49006754488` 304 s); the other seven waited 2-20 s.

## Appendix — commands

Data collected read-only from `tipyaf/factory` on 2026-12-12:

```bash
gh run list --repo tipyaf/factory --limit 200 \
  --json databaseId,displayTitle,name,workflowName,headBranch,event,conclusion,status,createdAt,updatedAt,startedAt,headSha,url
# -> 136 runs, every one status:completed

gh run view <id> --repo tipyaf/factory --json jobs
# -> job + step timings; run for the 10 slowest runs and the 35 cancelled runs

sed -n '1,30p' .github/workflows/ci.yml
# -> the CI workflow: the concurrency group and cancel-in-progress
```

Duration (`updatedAt - startedAt`, seconds), the medians/p90/max, the cancel lags and the step durations were computed from that output with Node scripts kept in `/tmp` (not committed). Median and p90 use linear interpolation.
