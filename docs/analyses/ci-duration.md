# CI duration and options

> **Update 2026-12-13 (re-measured 2026-12-13T22:40Z) — the repository is public again.** The repository has been public again since 2026-12-13T21:01:37Z (a user decision; `gh api repos/tipyaf/factory` → `visibility: public`, `updated_at: 2026-12-13T21:01:37Z`; recorded in PR #92). Everything below was written while the repository was private and is **historical**: the 19–21 min figures, the recommendation and option (e) describe the private period, and option (e), making the repository public, **is done**.
>
> Completed CI runs created after the reversal (`gh run list --repo tipyaf/factory --workflow ci.yml`, `updatedAt - createdAt`, same definition as below):
>
> | Run | Created (UTC) | Event | Conclusion | Duration (s) |
> |---|---|---|---|---|
> | [49163516431](https://github.com/tipyaf/factory/actions/runs/49163516431) | 21:03:26Z | pull_request (#92) | success | 714 |
> | [49165037375](https://github.com/tipyaf/factory/actions/runs/49165037375) | 21:17:17Z | push (main) | success | 467 |
> | [49167133097](https://github.com/tipyaf/factory/actions/runs/49167133097) | 21:36:49Z | pull_request (#77) | success | 454 |
> | [49168013362](https://github.com/tipyaf/factory/actions/runs/49168013362) | 21:45:09Z | push (main) | success | 560 |
> | [49170034775](https://github.com/tipyaf/factory/actions/runs/49170034775) | 22:04:24Z | pull_request (#93) | success | 462 |
> | [49170937424](https://github.com/tipyaf/factory/actions/runs/49170937424) | 22:12:40Z | push (main) | success | 479 |
>
> Five of the six runs take 454–560 s (7.6–9.3 min), back in the "~8 min" range of the pre-private baseline in §1 (success median 461 s); the first one, created 2 min after the switch, took 714 s (not explained here). One more run (49173677010) was still in progress at query time and is not counted. Per-step timings were not re-measured, so the "same test work, fewer cores" reading of §5 stays an inference, not a measurement. The **45-minute job timeout (PR #86) is kept**: it is harmless at 8 min per run and still protects against a slow or hung runner.

- What this file answers: why CI runs went from ~8 min to 19–21 min when the repository became private, which runs the 20-minute job timeout cancelled and why, and what the options are for duration and cost. Recommendation first. No workflow file and no setting is changed here.
- As of `b1add0b` (`origin/main`, 2026-12-13). The run data was queried 2026-12-13T19:23:27Z.
- Sources (all read-only; every command in the [appendix](#appendix--commands)):
  - `gh run list --repo tipyaf/factory --workflow ci.yml --limit 200` returned **200 runs**, 2026-12-07T19:51:59Z to 2026-12-13T19:21:16Z. The list hit its limit: a `--limit 260` query returned **207** runs — 6 older than the 200-run window (the first CI run is [47836420675](https://github.com/tipyaf/factory/actions/runs/47836420675), 2026-12-07T13:58:24Z) and 1 newer, created after the query. The window covers every run of 2026-12-13.
  - `gh run view <id> --json jobs` for job and step timestamps; `gh run view <id> --log` for the vitest `Duration` lines and the runner image; `GET repos/tipyaf/factory/check-runs/<job>/annotations` for the cancellation reason of each cancelled run.
- Duration definition: `updatedAt - createdAt`, in seconds — the same definition as [ci-durations.md](ci-durations.md). For the 5 runs still in progress at query time, the figure is partial (time elapsed at 19:23:27Z).
- The repository became **private** at 2026-12-13T14:06:00Z (`gh api repos/tipyaf/factory` → `visibility: private`, `updated_at: 2026-12-13T14:06:00Z`; recorded in [fork-pr-approval.md](fork-pr-approval.md) and in PR #84). The before/after cut below is the run's `createdAt` against 2026-12-13T14:06Z.

## Recommendation (historical — written while the repository was private)

1. **Keep the 45-minute timeout** (option a). Free, already in place (PR #86, merged 2026-12-13T19:19:40Z), and it ends the timeout cancellations. It does not make CI faster.
2. If the 19–21 min wall-clock becomes a bottleneck, **shard the integration suite** (option c) — the integration suite is 958–1094 s of the 973–1111 s `pnpm test` step — with the job split (option b) as the simpler subset. Both keep the total minutes about the same; the estimates in §6 are derived from the measured step times, not measured themselves.
3. **Skipping the mutation dry-run on docs-only PRs** (option f) is a cheap add-on, but it saves only 13–20 s per run (measured). The slowest step is `pnpm test`, not the mutation dry-run (§4).
4. **Larger runners** (option d) cost money. **Making the repository public** (option e) was the user's decision; it has since been taken (see the update above).

## 1. Before and after the repository went private

| Period | Runs | success | cancelled | failure | in progress at query | success median (s) | success max (s) |
|---|---|---|---|---|---|---|---|
| before 14:06Z | 188 | 133 | 53 | 2 | 0 | 461 | 917 |
| after 14:06Z | 12 | 3 | 4 | 0 | 5 | 1177 | 2299 |

- Before: the success median is 461 s (~7.7 min), the max 917 s — the "~8 min" baseline. (The 200-run window starts 2026-12-07T19:51:59Z; the 6 older runs are not in the table.)
- After: the 3 completed successes are 1144 s, 1177 s and 2299 s. The 2299 s run ([49147425230](https://github.com/tipyaf/factory/actions/runs/49147425230), PR #84) waited **1268 s for a runner** before its job started; its job then took 1030 s. The other two jobs took 1136 s and 1172 s.
- So after the change a job takes 17–20 min against ~7–8 min before, and the run wall-clock adds the queue time on top.
- The 5 in-progress runs at query time (created 19:12:11Z–19:21:16Z) carry partial durations in the table.

## 2. Every run

All 200 runs of the queried window, oldest first; duration in seconds; period by `createdAt` against 2026-12-13T14:06Z. "in progress" = no conclusion at query time; its duration is the time elapsed at 19:23:27Z.

| Run | Event | Branch | Conclusion | Created (UTC) | Duration (s) | Period |
|---|---|---|---|---|---|---|
| [47904457196](https://github.com/tipyaf/factory/actions/runs/47904457196) | pull_request | `fix/engine-absolute-permission-rules` | success | 2026-12-07T19:51:59Z | 186 | before |
| [47905188988](https://github.com/tipyaf/factory/actions/runs/47905188988) | pull_request | `fx/REQ-014/integration` | success | 2026-12-07T19:55:11Z | 194 | before |
| [47909957064](https://github.com/tipyaf/factory/actions/runs/47909957064) | push | `main` | success | 2026-12-07T20:19:02Z | 140 | before |
| [47913523560](https://github.com/tipyaf/factory/actions/runs/47913523560) | pull_request | `fx/REQ-007/integration` | success | 2026-12-07T20:37:22Z | 162 | before |
| [47914760831](https://github.com/tipyaf/factory/actions/runs/47914760831) | push | `main` | success | 2026-12-07T20:43:54Z | 210 | before |
| [48023463328](https://github.com/tipyaf/factory/actions/runs/48023463328) | pull_request | `fix/red-gate-lint-tests` | success | 2026-12-08T08:50:45Z | 158 | before |
| [48026402394](https://github.com/tipyaf/factory/actions/runs/48026402394) | push | `main` | success | 2026-12-08T09:08:51Z | 152 | before |
| [48028891321](https://github.com/tipyaf/factory/actions/runs/48028891321) | pull_request | `fx/REQ-008/integration` | success | 2026-12-08T09:23:24Z | 241 | before |
| [48029662095](https://github.com/tipyaf/factory/actions/runs/48029662095) | push | `main` | success | 2026-12-08T09:27:54Z | 161 | before |
| [48039696719](https://github.com/tipyaf/factory/actions/runs/48039696719) | pull_request | `fx/REQ-009/integration` | success | 2026-12-08T10:26:22Z | 203 | before |
| [48040296528](https://github.com/tipyaf/factory/actions/runs/48040296528) | push | `main` | success | 2026-12-08T10:29:56Z | 209 | before |
| [48084050069](https://github.com/tipyaf/factory/actions/runs/48084050069) | pull_request | `fx/REQ-011/integration` | success | 2026-12-08T14:39:40Z | 340 | before |
| [48085246729](https://github.com/tipyaf/factory/actions/runs/48085246729) | push | `main` | success | 2026-12-08T14:45:41Z | 267 | before |
| [48090636034](https://github.com/tipyaf/factory/actions/runs/48090636034) | pull_request | `claude/fix-review-replay-84d2f2` | cancelled | 2026-12-08T15:12:16Z | 283 | before |
| [48091550800](https://github.com/tipyaf/factory/actions/runs/48091550800) | pull_request | `claude/fix-review-replay-84d2f2` | success | 2026-12-08T15:16:40Z | 361 | before |
| [48092866654](https://github.com/tipyaf/factory/actions/runs/48092866654) | push | `main` | success | 2026-12-08T15:23:02Z | 261 | before |
| [48102354420](https://github.com/tipyaf/factory/actions/runs/48102354420) | pull_request | `fix/review-test-gap` | success | 2026-12-08T16:09:18Z | 337 | before |
| [48103578978](https://github.com/tipyaf/factory/actions/runs/48103578978) | push | `main` | success | 2026-12-08T16:15:08Z | 368 | before |
| [48143181584](https://github.com/tipyaf/factory/actions/runs/48143181584) | pull_request | `fix/review-round-tests` | success | 2026-12-08T19:32:09Z | 373 | before |
| [48144510378](https://github.com/tipyaf/factory/actions/runs/48144510378) | push | `main` | success | 2026-12-08T19:38:49Z | 245 | before |
| [48194872097](https://github.com/tipyaf/factory/actions/runs/48194872097) | pull_request | `fix/review-round-resume` | success | 2026-12-09T00:18:48Z | 296 | before |
| [48195673976](https://github.com/tipyaf/factory/actions/runs/48195673976) | push | `main` | success | 2026-12-09T00:24:06Z | 318 | before |
| [48198021715](https://github.com/tipyaf/factory/actions/runs/48198021715) | pull_request | `fx/REQ-012/integration` | success | 2026-12-09T00:39:52Z | 310 | before |
| [48198861423](https://github.com/tipyaf/factory/actions/runs/48198861423) | push | `main` | success | 2026-12-09T00:45:28Z | 340 | before |
| [48263985348](https://github.com/tipyaf/factory/actions/runs/48263985348) | pull_request | `fix/test-lint-dispute` | success | 2026-12-09T08:45:56Z | 459 | before |
| [48265296770](https://github.com/tipyaf/factory/actions/runs/48265296770) | push | `main` | success | 2026-12-09T08:54:04Z | 466 | before |
| [48269392697](https://github.com/tipyaf/factory/actions/runs/48269392697) | pull_request | `fx/REQ-013/integration` | success | 2026-12-09T09:18:32Z | 498 | before |
| [48270890075](https://github.com/tipyaf/factory/actions/runs/48270890075) | push | `main` | success | 2026-12-09T09:27:22Z | 382 | before |
| [48282162402](https://github.com/tipyaf/factory/actions/runs/48282162402) | pull_request | `claude/w1-review-cc7068` | success | 2026-12-09T10:32:24Z | 374 | before |
| [48291705225](https://github.com/tipyaf/factory/actions/runs/48291705225) | pull_request | `claude/w1-review-cc7068` | success | 2026-12-09T11:28:22Z | 329 | before |
| [48292731824](https://github.com/tipyaf/factory/actions/runs/48292731824) | push | `main` | success | 2026-12-09T11:34:20Z | 346 | before |
| [48326202795](https://github.com/tipyaf/factory/actions/runs/48326202795) | pull_request | `claude/lot-2-0-specs-3417ed` | success | 2026-12-09T14:37:56Z | 390 | before |
| [48327677432](https://github.com/tipyaf/factory/actions/runs/48327677432) | push | `main` | success | 2026-12-09T14:45:03Z | 490 | before |
| [48330036835](https://github.com/tipyaf/factory/actions/runs/48330036835) | pull_request | `claude/lot-2-0-tests-kind` | success | 2026-12-09T14:56:31Z | 487 | before |
| [48331811566](https://github.com/tipyaf/factory/actions/runs/48331811566) | push | `main` | success | 2026-12-09T15:05:06Z | 498 | before |
| [48749060932](https://github.com/tipyaf/factory/actions/runs/48749060932) | pull_request | `fix/review-round-dispute` | success | 2026-12-11T08:54:19Z | 321 | before |
| [48749919232](https://github.com/tipyaf/factory/actions/runs/48749919232) | push | `main` | success | 2026-12-11T09:00:05Z | 409 | before |
| [48873695697](https://github.com/tipyaf/factory/actions/runs/48873695697) | pull_request | `fx/REQ-015/integration` | success | 2026-12-11T20:54:35Z | 406 | before |
| [48874939101](https://github.com/tipyaf/factory/actions/runs/48874939101) | push | `main` | success | 2026-12-11T21:01:51Z | 397 | before |
| [48915015096](https://github.com/tipyaf/factory/actions/runs/48915015096) | pull_request | `claude/docs-readme-status-5f67f5` | success | 2026-12-12T01:46:42Z | 402 | before |
| [48916152087](https://github.com/tipyaf/factory/actions/runs/48916152087) | pull_request | `claude/adr-0067-hotfix-lane` | success | 2026-12-12T01:57:32Z | 395 | before |
| [48928627260](https://github.com/tipyaf/factory/actions/runs/48928627260) | push | `main` | success | 2026-12-12T04:04:04Z | 583 | before |
| [48934745071](https://github.com/tipyaf/factory/actions/runs/48934745071) | pull_request | `fx/REQ-016/integration` | success | 2026-12-12T05:10:22Z | 428 | before |
| [48954029675](https://github.com/tipyaf/factory/actions/runs/48954029675) | push | `main` | success | 2026-12-12T08:46:13Z | 602 | before |
| [48954250910](https://github.com/tipyaf/factory/actions/runs/48954250910) | pull_request | `claude/adr-0067-hotfix-lane` | success | 2026-12-12T08:48:41Z | 640 | before |
| [48955231844](https://github.com/tipyaf/factory/actions/runs/48955231844) | push | `main` | success | 2026-12-12T08:59:52Z | 468 | before |
| [48955739225](https://github.com/tipyaf/factory/actions/runs/48955739225) | pull_request | `fx/REQ-017/integration` | success | 2026-12-12T09:05:14Z | 430 | before |
| [48957048436](https://github.com/tipyaf/factory/actions/runs/48957048436) | push | `main` | success | 2026-12-12T09:19:43Z | 614 | before |
| [48975827202](https://github.com/tipyaf/factory/actions/runs/48975827202) | pull_request | `claude/mutation-debt-specs-c260bb` | success | 2026-12-12T12:45:25Z | 619 | before |
| [48976842467](https://github.com/tipyaf/factory/actions/runs/48976842467) | push | `main` | success | 2026-12-12T12:56:19Z | 472 | before |
| [48978363689](https://github.com/tipyaf/factory/actions/runs/48978363689) | pull_request | `fx/REQ-018/integration` | success | 2026-12-12T13:12:38Z | 530 | before |
| [48978624545](https://github.com/tipyaf/factory/actions/runs/48978624545) | pull_request | `local/w2-findings` | cancelled | 2026-12-12T13:15:22Z | 322 | before |
| [48979104570](https://github.com/tipyaf/factory/actions/runs/48979104570) | pull_request | `local/w2-findings` | success | 2026-12-12T13:20:26Z | 443 | before |
| [48979239047](https://github.com/tipyaf/factory/actions/runs/48979239047) | push | `main` | success | 2026-12-12T13:21:49Z | 576 | before |
| [48979821200](https://github.com/tipyaf/factory/actions/runs/48979821200) | pull_request | `local/w2-findings` | success | 2026-12-12T13:28:04Z | 427 | before |
| [48980370794](https://github.com/tipyaf/factory/actions/runs/48980370794) | pull_request | `local/run-costs` | success | 2026-12-12T13:33:46Z | 624 | before |
| [48980504544](https://github.com/tipyaf/factory/actions/runs/48980504544) | pull_request | `fx/REQ-019/integration` | success | 2026-12-12T13:35:13Z | 383 | before |
| [48980510308](https://github.com/tipyaf/factory/actions/runs/48980510308) | pull_request | `local/stuck-data` | success | 2026-12-12T13:35:16Z | 630 | before |
| [48980559184](https://github.com/tipyaf/factory/actions/runs/48980559184) | push | `main` | cancelled | 2026-12-12T13:35:46Z | 398 | before |
| [48980645879](https://github.com/tipyaf/factory/actions/runs/48980645879) | pull_request | `local/docs-links` | success | 2026-12-12T13:36:43Z | 418 | before |
| [48981153463](https://github.com/tipyaf/factory/actions/runs/48981153463) | push | `main` | success | 2026-12-12T13:42:06Z | 514 | before |
| [48982173381](https://github.com/tipyaf/factory/actions/runs/48982173381) | push | `main` | cancelled | 2026-12-12T13:53:02Z | 7 | before |
| [48982179305](https://github.com/tipyaf/factory/actions/runs/48982179305) | push | `main` | cancelled | 2026-12-12T13:53:06Z | 14 | before |
| [48982184008](https://github.com/tipyaf/factory/actions/runs/48982184008) | push | `main` | success | 2026-12-12T13:53:09Z | 456 | before |
| [48982304407](https://github.com/tipyaf/factory/actions/runs/48982304407) | pull_request | `local/run-costs` | success | 2026-12-12T13:54:28Z | 426 | before |
| [48982465863](https://github.com/tipyaf/factory/actions/runs/48982465863) | pull_request | `local/stuck-data` | success | 2026-12-12T13:56:14Z | 476 | before |
| [48982714614](https://github.com/tipyaf/factory/actions/runs/48982714614) | pull_request | `local/tests-without-ac` | success | 2026-12-12T13:59:00Z | 716 | before |
| [48982779470](https://github.com/tipyaf/factory/actions/runs/48982779470) | pull_request | `local/readme-status` | success | 2026-12-12T13:59:44Z | 617 | before |
| [48983205320](https://github.com/tipyaf/factory/actions/runs/48983205320) | pull_request | `local/review-baseline` | success | 2026-12-12T14:03:56Z | 478 | before |
| [48983447983](https://github.com/tipyaf/factory/actions/runs/48983447983) | pull_request | `local/loop-map` | success | 2026-12-12T14:06:26Z | 568 | before |
| [48983582175](https://github.com/tipyaf/factory/actions/runs/48983582175) | pull_request | `local/deps-report` | success | 2026-12-12T14:07:51Z | 448 | before |
| [48983785450](https://github.com/tipyaf/factory/actions/runs/48983785450) | pull_request | `local/test-durations` | success | 2026-12-12T14:10:00Z | 462 | before |
| [48987785082](https://github.com/tipyaf/factory/actions/runs/48987785082) | push | `main` | cancelled | 2026-12-12T14:50:39Z | 7 | before |
| [48987793659](https://github.com/tipyaf/factory/actions/runs/48987793659) | push | `main` | cancelled | 2026-12-12T14:50:44Z | 5 | before |
| [48987799973](https://github.com/tipyaf/factory/actions/runs/48987799973) | push | `main` | cancelled | 2026-12-12T14:50:47Z | 6 | before |
| [48987806522](https://github.com/tipyaf/factory/actions/runs/48987806522) | push | `main` | cancelled | 2026-12-12T14:50:51Z | 5 | before |
| [48987812371](https://github.com/tipyaf/factory/actions/runs/48987812371) | push | `main` | cancelled | 2026-12-12T14:50:55Z | 305 | before |
| [48987818430](https://github.com/tipyaf/factory/actions/runs/48987818430) | push | `main` | cancelled | 2026-12-12T14:50:58Z | 6 | before |
| [48987825134](https://github.com/tipyaf/factory/actions/runs/48987825134) | push | `main` | success | 2026-12-12T14:51:02Z | 693 | before |
| [48987985869](https://github.com/tipyaf/factory/actions/runs/48987985869) | pull_request | `local/stuck-data` | success | 2026-12-12T14:52:41Z | 592 | before |
| [48989233681](https://github.com/tipyaf/factory/actions/runs/48989233681) | push | `main` | success | 2026-12-12T15:05:08Z | 470 | before |
| [49005810226](https://github.com/tipyaf/factory/actions/runs/49005810226) | pull_request | `claude/w2-specs-81fb42` | success | 2026-12-12T17:46:25Z | 535 | before |
| [49005986639](https://github.com/tipyaf/factory/actions/runs/49005986639) | pull_request | `local/w1-findings-count` | success | 2026-12-12T17:48:09Z | 427 | before |
| [49006748612](https://github.com/tipyaf/factory/actions/runs/49006748612) | push | `main` | cancelled | 2026-12-12T17:55:42Z | 305 | before |
| [49006754488](https://github.com/tipyaf/factory/actions/runs/49006754488) | push | `main` | cancelled | 2026-12-12T17:55:45Z | 626 | before |
| [49006791574](https://github.com/tipyaf/factory/actions/runs/49006791574) | pull_request | `local/cli-cache-ttl` | success | 2026-12-12T17:56:08Z | 407 | before |
| [49006934602](https://github.com/tipyaf/factory/actions/runs/49006934602) | pull_request | `local/fx-reference` | success | 2026-12-12T17:57:37Z | 380 | before |
| [49007091446](https://github.com/tipyaf/factory/actions/runs/49007091446) | pull_request | `local/w2-plan-figures` | success | 2026-12-12T17:59:14Z | 446 | before |
| [49007800703](https://github.com/tipyaf/factory/actions/runs/49007800703) | push | `main` | cancelled | 2026-12-12T18:05:53Z | 4 | before |
| [49007806721](https://github.com/tipyaf/factory/actions/runs/49007806721) | push | `main` | cancelled | 2026-12-12T18:05:56Z | 99 | before |
| [49007917365](https://github.com/tipyaf/factory/actions/runs/49007917365) | pull_request | `local/docs-index` | success | 2026-12-12T18:07:01Z | 447 | before |
| [49007950656](https://github.com/tipyaf/factory/actions/runs/49007950656) | push | `main` | cancelled | 2026-12-12T18:07:19Z | 492 | before |
| [49008263622](https://github.com/tipyaf/factory/actions/runs/49008263622) | pull_request | `local/request-target-map` | success | 2026-12-12T18:10:23Z | 462 | before |
| [49008503402](https://github.com/tipyaf/factory/actions/runs/49008503402) | pull_request | `local/specs-stage-map` | cancelled | 2026-12-12T18:12:44Z | 212 | before |
| [49008738493](https://github.com/tipyaf/factory/actions/runs/49008738493) | pull_request | `local/design-dossier-sources` | success | 2026-12-12T18:15:04Z | 483 | before |
| [49008757830](https://github.com/tipyaf/factory/actions/runs/49008757830) | push | `main` | cancelled | 2026-12-12T18:15:13Z | 244 | before |
| [49008841119](https://github.com/tipyaf/factory/actions/runs/49008841119) | pull_request | `local/specs-stage-map` | success | 2026-12-12T18:15:59Z | 492 | before |
| [49008906719](https://github.com/tipyaf/factory/actions/runs/49008906719) | pull_request | `local/scheduler-sources` | cancelled | 2026-12-12T18:16:38Z | 85 | before |
| [49009024402](https://github.com/tipyaf/factory/actions/runs/49009024402) | pull_request | `local/scheduler-sources` | cancelled | 2026-12-12T18:17:46Z | 445 | before |
| [49009135404](https://github.com/tipyaf/factory/actions/runs/49009135404) | pull_request | `local/arch-breakdown-sources` | success | 2026-12-12T18:18:50Z | 494 | before |
| [49009153374](https://github.com/tipyaf/factory/actions/runs/49009153374) | push | `main` | cancelled | 2026-12-12T18:19:01Z | 347 | before |
| [49009639290](https://github.com/tipyaf/factory/actions/runs/49009639290) | pull_request | `local/acceptance-sources` | cancelled | 2026-12-12T18:23:38Z | 237 | before |
| [49009730425](https://github.com/tipyaf/factory/actions/runs/49009730425) | push | `main` | cancelled | 2026-12-12T18:24:31Z | 4 | before |
| [49009735807](https://github.com/tipyaf/factory/actions/runs/49009735807) | push | `main` | success | 2026-12-12T18:24:34Z | 514 | before |
| [49009770870](https://github.com/tipyaf/factory/actions/runs/49009770870) | pull_request | `local/scheduler-sources` | success | 2026-12-12T18:24:55Z | 527 | before |
| [49010018615](https://github.com/tipyaf/factory/actions/runs/49010018615) | pull_request | `local/acceptance-sources` | success | 2026-12-12T18:27:17Z | 523 | before |
| [49010095254](https://github.com/tipyaf/factory/actions/runs/49010095254) | pull_request | `local/w1-anchor` | cancelled | 2026-12-12T18:28:02Z | 286 | before |
| [49010290199](https://github.com/tipyaf/factory/actions/runs/49010290199) | pull_request | `local/lot-2-4-scope` | cancelled | 2026-12-12T18:29:58Z | 87 | before |
| [49010426745](https://github.com/tipyaf/factory/actions/runs/49010426745) | pull_request | `local/lot-2-4-scope` | cancelled | 2026-12-12T18:31:07Z | 410 | before |
| [49010572594](https://github.com/tipyaf/factory/actions/runs/49010572594) | pull_request | `local/w1-anchor` | success | 2026-12-12T18:32:31Z | 458 | before |
| [49010721918](https://github.com/tipyaf/factory/actions/runs/49010721918) | pull_request | `local/stuck-sources` | success | 2026-12-12T18:33:59Z | 422 | before |
| [49010749283](https://github.com/tipyaf/factory/actions/runs/49010749283) | push | `main` | success | 2026-12-12T18:34:14Z | 427 | before |
| [49010764694](https://github.com/tipyaf/factory/actions/runs/49010764694) | pull_request | `local/arch-breakdown-sources` | success | 2026-12-12T18:34:23Z | 432 | before |
| [49011015892](https://github.com/tipyaf/factory/actions/runs/49011015892) | pull_request | `local/config-reference` | success | 2026-12-12T18:36:47Z | 432 | before |
| [49011107353](https://github.com/tipyaf/factory/actions/runs/49011107353) | pull_request | `local/lot-2-4-scope` | success | 2026-12-12T18:37:40Z | 645 | before |
| [49011455655](https://github.com/tipyaf/factory/actions/runs/49011455655) | pull_request | `local/glossary-check` | cancelled | 2026-12-12T18:41:00Z | 38 | before |
| [49011511322](https://github.com/tipyaf/factory/actions/runs/49011511322) | pull_request | `local/glossary-check` | cancelled | 2026-12-12T18:41:33Z | 382 | before |
| [49011590209](https://github.com/tipyaf/factory/actions/runs/49011590209) | push | `main` | cancelled | 2026-12-12T18:42:18Z | 612 | before |
| [49011665093](https://github.com/tipyaf/factory/actions/runs/49011665093) | pull_request | `local/acceptance-sources` | success | 2026-12-12T18:43:01Z | 546 | before |
| [49012136931](https://github.com/tipyaf/factory/actions/runs/49012136931) | pull_request | `local/glossary-check` | success | 2026-12-12T18:47:37Z | 648 | before |
| [49012234533](https://github.com/tipyaf/factory/actions/runs/49012234533) | pull_request | `local/adr-map` | success | 2026-12-12T18:48:35Z | 418 | before |
| [49012625109](https://github.com/tipyaf/factory/actions/runs/49012625109) | push | `main` | cancelled | 2026-12-12T18:52:24Z | 4 | before |
| [49012630205](https://github.com/tipyaf/factory/actions/runs/49012630205) | push | `main` | cancelled | 2026-12-12T18:52:27Z | 4 | before |
| [49012635715](https://github.com/tipyaf/factory/actions/runs/49012635715) | push | `main` | cancelled | 2026-12-12T18:52:30Z | 6 | before |
| [49012641486](https://github.com/tipyaf/factory/actions/runs/49012641486) | push | `main` | cancelled | 2026-12-12T18:52:33Z | 6 | before |
| [49012647479](https://github.com/tipyaf/factory/actions/runs/49012647479) | push | `main` | success | 2026-12-12T18:52:37Z | 421 | before |
| [49013508271](https://github.com/tipyaf/factory/actions/runs/49013508271) | pull_request | `local/glossary-check` | success | 2026-12-12T19:01:07Z | 484 | before |
| [49013677033](https://github.com/tipyaf/factory/actions/runs/49013677033) | pull_request | `local/adr-map` | success | 2026-12-12T19:02:47Z | 475 | before |
| [49014642752](https://github.com/tipyaf/factory/actions/runs/49014642752) | push | `main` | cancelled | 2026-12-12T19:12:11Z | 304 | before |
| [49014648724](https://github.com/tipyaf/factory/actions/runs/49014648724) | push | `main` | success | 2026-12-12T19:12:14Z | 917 | before |
| [49036619570](https://github.com/tipyaf/factory/actions/runs/49036619570) | pull_request | `fx/REQ-020/integration` | success | 2026-12-12T22:50:20Z | 686 | before |
| [49036689995](https://github.com/tipyaf/factory/actions/runs/49036689995) | pull_request | `local/prompts-baseline` | cancelled | 2026-12-12T22:51:03Z | 227 | before |
| [49037024924](https://github.com/tipyaf/factory/actions/runs/49037024924) | pull_request | `local/prompts-baseline` | success | 2026-12-12T22:54:33Z | 600 | before |
| [49037757224](https://github.com/tipyaf/factory/actions/runs/49037757224) | push | `main` | cancelled | 2026-12-12T23:02:10Z | 200 | before |
| [49038014158](https://github.com/tipyaf/factory/actions/runs/49038014158) | pull_request | `local/reviewer-trial` | cancelled | 2026-12-12T23:04:49Z | 404 | before |
| [49038054085](https://github.com/tipyaf/factory/actions/runs/49038054085) | push | `main` | success | 2026-12-12T23:05:13Z | 623 | before |
| [49038646747](https://github.com/tipyaf/factory/actions/runs/49038646747) | pull_request | `local/reviewer-trial` | success | 2026-12-12T23:11:16Z | 461 | before |
| [49038743744](https://github.com/tipyaf/factory/actions/runs/49038743744) | pull_request | `local/ci-durations` | success | 2026-12-12T23:12:15Z | 404 | before |
| [49039471625](https://github.com/tipyaf/factory/actions/runs/49039471625) | push | `main` | cancelled | 2026-12-12T23:19:44Z | 6 | before |
| [49039476059](https://github.com/tipyaf/factory/actions/runs/49039476059) | push | `main` | success | 2026-12-12T23:19:47Z | 458 | before |
| [49040301351](https://github.com/tipyaf/factory/actions/runs/49040301351) | pull_request | `local/w2-findings-update` | success | 2026-12-12T23:28:20Z | 456 | before |
| [49041075804](https://github.com/tipyaf/factory/actions/runs/49041075804) | pull_request | `local/w2-findings-update` | success | 2026-12-12T23:36:32Z | 594 | before |
| [49041394055](https://github.com/tipyaf/factory/actions/runs/49041394055) | pull_request | `fx/REQ-021/integration` | failure | 2026-12-12T23:40:04Z | 45 | before |
| [49041782430](https://github.com/tipyaf/factory/actions/runs/49041782430) | pull_request | `fx/REQ-021/integration` | success | 2026-12-12T23:44:16Z | 462 | before |
| [49042223206](https://github.com/tipyaf/factory/actions/runs/49042223206) | push | `main` | cancelled | 2026-12-12T23:49:07Z | 205 | before |
| [49042513804](https://github.com/tipyaf/factory/actions/runs/49042513804) | push | `main` | success | 2026-12-12T23:52:15Z | 690 | before |
| [49042751398](https://github.com/tipyaf/factory/actions/runs/49042751398) | pull_request | `local/override-register` | success | 2026-12-12T23:54:57Z | 453 | before |
| [49042770668](https://github.com/tipyaf/factory/actions/runs/49042770668) | pull_request | `local/w2-plan-vs-actual` | success | 2026-12-12T23:55:09Z | 456 | before |
| [49043120599](https://github.com/tipyaf/factory/actions/runs/49043120599) | pull_request | `local/reviewer-trial-2` | success | 2026-12-12T23:59:12Z | 538 | before |
| [49043342196](https://github.com/tipyaf/factory/actions/runs/49043342196) | pull_request | `local/w2-findings-lot-2-2` | success | 2026-12-13T00:01:30Z | 434 | before |
| [49044072967](https://github.com/tipyaf/factory/actions/runs/49044072967) | pull_request | `local/override-register` | success | 2026-12-13T00:09:24Z | 465 | before |
| [49045073824](https://github.com/tipyaf/factory/actions/runs/49045073824) | push | `main` | cancelled | 2026-12-13T00:20:14Z | 16 | before |
| [49045095439](https://github.com/tipyaf/factory/actions/runs/49045095439) | push | `main` | cancelled | 2026-12-13T00:20:27Z | 15 | before |
| [49045108973](https://github.com/tipyaf/factory/actions/runs/49045108973) | push | `main` | cancelled | 2026-12-13T00:20:35Z | 5 | before |
| [49045115232](https://github.com/tipyaf/factory/actions/runs/49045115232) | push | `main` | success | 2026-12-13T00:20:38Z | 538 | before |
| [49105700301](https://github.com/tipyaf/factory/actions/runs/49105700301) | pull_request | `local/cache-ttl-trial` | success | 2026-12-13T11:47:29Z | 674 | before |
| [49105711991](https://github.com/tipyaf/factory/actions/runs/49105711991) | pull_request | `local/l2-readiness` | cancelled | 2026-12-13T11:47:37Z | 541 | before |
| [49106511573](https://github.com/tipyaf/factory/actions/runs/49106511573) | pull_request | `local/l2-readiness` | success | 2026-12-13T11:56:20Z | 543 | before |
| [49106866704](https://github.com/tipyaf/factory/actions/runs/49106866704) | push | `main` | success | 2026-12-13T12:00:18Z | 483 | before |
| [49108294156](https://github.com/tipyaf/factory/actions/runs/49108294156) | push | `main` | success | 2026-12-13T12:15:18Z | 616 | before |
| [49108782313](https://github.com/tipyaf/factory/actions/runs/49108782313) | pull_request | `claude/token-study-9ab4f3` | cancelled | 2026-12-13T12:20:27Z | 13 | before |
| [49108795209](https://github.com/tipyaf/factory/actions/runs/49108795209) | pull_request | `claude/token-study-9ab4f3` | success | 2026-12-13T12:20:34Z | 449 | before |
| [49109275534](https://github.com/tipyaf/factory/actions/runs/49109275534) | pull_request | `fx/REQ-022/integration` | success | 2026-12-13T12:25:33Z | 498 | before |
| [49109585617](https://github.com/tipyaf/factory/actions/runs/49109585617) | push | `main` | success | 2026-12-13T12:28:54Z | 456 | before |
| [49110163919](https://github.com/tipyaf/factory/actions/runs/49110163919) | pull_request | `claude/req-023-specs-cddc4c` | success | 2026-12-13T12:34:45Z | 433 | before |
| [49111501956](https://github.com/tipyaf/factory/actions/runs/49111501956) | pull_request | `local/t39-oq-followup` | success | 2026-12-13T12:48:34Z | 489 | before |
| [49111776050](https://github.com/tipyaf/factory/actions/runs/49111776050) | pull_request | `local/adr-0065-terms` | cancelled | 2026-12-13T12:51:22Z | 437 | before |
| [49112005433](https://github.com/tipyaf/factory/actions/runs/49112005433) | push | `main` | cancelled | 2026-12-13T12:53:42Z | 352 | before |
| [49112066513](https://github.com/tipyaf/factory/actions/runs/49112066513) | pull_request | `claude/req-023-specs-cddc4c` | success | 2026-12-13T12:54:22Z | 442 | before |
| [49112262211](https://github.com/tipyaf/factory/actions/runs/49112262211) | pull_request | `local/req-024-specs` | success | 2026-12-13T12:56:24Z | 536 | before |
| [49112440777](https://github.com/tipyaf/factory/actions/runs/49112440777) | pull_request | `local/adr-0065-terms` | success | 2026-12-13T12:58:20Z | 717 | before |
| [49112526835](https://github.com/tipyaf/factory/actions/runs/49112526835) | push | `main` | cancelled | 2026-12-13T12:59:17Z | 500 | before |
| [49112723396](https://github.com/tipyaf/factory/actions/runs/49112723396) | pull_request | `local/lot-2-3-findings` | cancelled | 2026-12-13T13:01:07Z | 356 | before |
| [49112806067](https://github.com/tipyaf/factory/actions/runs/49112806067) | pull_request | `local/cache-ttl-req022` | success | 2026-12-13T13:01:56Z | 707 | before |
| [49113286368](https://github.com/tipyaf/factory/actions/runs/49113286368) | pull_request | `local/lot-2-3-findings` | success | 2026-12-13T13:06:45Z | 705 | before |
| [49113346032](https://github.com/tipyaf/factory/actions/runs/49113346032) | push | `main` | cancelled | 2026-12-13T13:07:20Z | 519 | before |
| [49114114796](https://github.com/tipyaf/factory/actions/runs/49114114796) | pull_request | `local/req-024-specs` | cancelled | 2026-12-13T13:15:01Z | 256 | before |
| [49114191892](https://github.com/tipyaf/factory/actions/runs/49114191892) | push | `main` | cancelled | 2026-12-13T13:15:41Z | 31 | before |
| [49114230548](https://github.com/tipyaf/factory/actions/runs/49114230548) | push | `main` | cancelled | 2026-12-13T13:16:04Z | 428 | before |
| [49114521049](https://github.com/tipyaf/factory/actions/runs/49114521049) | pull_request | `local/req-024-specs` | failure | 2026-12-13T13:18:59Z | 641 | before |
| [49114922097](https://github.com/tipyaf/factory/actions/runs/49114922097) | push | `main` | success | 2026-12-13T13:22:53Z | 493 | before |
| [49115137239](https://github.com/tipyaf/factory/actions/runs/49115137239) | pull_request | `local/t50-fork-pr` | success | 2026-12-13T13:25:02Z | 651 | before |
| [49115509351](https://github.com/tipyaf/factory/actions/runs/49115509351) | pull_request | `local/t46-run-costs` | success | 2026-12-13T13:28:46Z | 476 | before |
| [49116384604](https://github.com/tipyaf/factory/actions/runs/49116384604) | push | `main` | cancelled | 2026-12-13T13:37:19Z | 15 | before |
| [49116402608](https://github.com/tipyaf/factory/actions/runs/49116402608) | push | `main` | success | 2026-12-13T13:37:31Z | 467 | before |
| [49116959196](https://github.com/tipyaf/factory/actions/runs/49116959196) | pull_request | `local/req-024-specs` | success | 2026-12-13T13:43:06Z | 462 | before |
| [49118685654](https://github.com/tipyaf/factory/actions/runs/49118685654) | pull_request | `local/t49-w2-review-draft` | success | 2026-12-13T14:00:27Z | 469 | before |
| [49118825278](https://github.com/tipyaf/factory/actions/runs/49118825278) | pull_request | `local/t48-lot-2-5-scope` | success | 2026-12-13T14:01:41Z | 485 | before |
| [49119700983](https://github.com/tipyaf/factory/actions/runs/49119700983) | push | `main` | cancelled | 2026-12-13T14:10:11Z | 10 | after |
| [49119714712](https://github.com/tipyaf/factory/actions/runs/49119714712) | push | `main` | success | 2026-12-13T14:10:17Z | 1144 | after |
| [49147425230](https://github.com/tipyaf/factory/actions/runs/49147425230) | pull_request | `local/fix6-repo-private` | success | 2026-12-13T18:32:14Z | 2299 | after |
| [49147766712](https://github.com/tipyaf/factory/actions/runs/49147766712) | pull_request | `fx/REQ-023/integration` | cancelled | 2026-12-13T18:35:29Z | 16 | after |
| [49147784100](https://github.com/tipyaf/factory/actions/runs/49147784100) | pull_request | `fx/REQ-023/integration` | cancelled | 2026-12-13T18:35:39Z | 1225 | after |
| [49150119603](https://github.com/tipyaf/factory/actions/runs/49150119603) | pull_request | `orchestrator/ci-timeout` | success | 2026-12-13T18:57:58Z | 1177 | after |
| [49151524130](https://github.com/tipyaf/factory/actions/runs/49151524130) | push | `main` | cancelled | 2026-12-13T19:10:51Z | 550 | after |
| [49151669410](https://github.com/tipyaf/factory/actions/runs/49151669410) | pull_request | `local/t51-adr-0065-answers` | in progress | 2026-12-13T19:12:11Z | 3 | after |
| [49152108088](https://github.com/tipyaf/factory/actions/runs/49152108088) | pull_request | `local/req-024-specs` | in progress | 2026-12-13T19:16:15Z | 4 | after |
| [49152471434](https://github.com/tipyaf/factory/actions/runs/49152471434) | push | `main` | in progress | 2026-12-13T19:19:43Z | 22 | after |
| [49152486169](https://github.com/tipyaf/factory/actions/runs/49152486169) | pull_request | `fx/REQ-023/integration` | in progress | 2026-12-13T19:19:51Z | 4 | after |
| [49152648649](https://github.com/tipyaf/factory/actions/runs/49152648649) | pull_request | `local/fix3-w2-draft-line` | in progress | 2026-12-13T19:21:16Z | 4 | after |

## 3. Cancelled runs and why

### After the repository went private — 4 runs, each checked against the annotations API

| Run | Branch | Duration (s) | Annotation (verbatim) | Reason |
|---|---|---|---|---|
| [49119700983](https://github.com/tipyaf/factory/actions/runs/49119700983) | `main` | 10 | "Canceling since a higher priority waiting request for ci-refs/heads/main exists" | concurrency — run [49119714712](https://github.com/tipyaf/factory/actions/runs/49119714712) created 6 s later |
| [49147766712](https://github.com/tipyaf/factory/actions/runs/49147766712) | `fx/REQ-023/integration` (PR #85, run 1) | 16 | "Canceling since a higher priority waiting request for ci-refs/pull/85/merge exists" | concurrency — run [49147784100](https://github.com/tipyaf/factory/actions/runs/49147784100) created 10 s later; cancelled during `pnpm/action-setup`, no test ran |
| [49147784100](https://github.com/tipyaf/factory/actions/runs/49147784100) | `fx/REQ-023/integration` (PR #85, run 2) | 1225 | "The job has exceeded the maximum execution time of 20m0s" | **job timeout** — cancelled during `pnpm test`; the job started 18:35:48Z and the cancellation landed at 18:56:00Z, 20 min 12 s in |
| [49151524130](https://github.com/tipyaf/factory/actions/runs/49151524130) | `main` | 550 | "Canceling since a higher priority waiting request for ci-refs/heads/main exists" | concurrency — the run triggered by #84's merge (19:10:49Z); cancelled when #86 merged (run [49152471434](https://github.com/tipyaf/factory/actions/runs/49152471434), created 19:19:43Z) |

### Before the repository went private — 53 runs

Durations 4–626 s. None could have reached the 20-minute job timeout (626 s < 1200 s). [ci-durations.md](ci-durations.md) classified the 35 cancelled runs up to its query as concurrency (rule: a newer run of the same workflow on the same branch overlapped the cancelled run); the workflow sets `concurrency.group: ci-${{ github.ref }}` with `cancel-in-progress: true` ([ci.yml](../../.github/workflows/ci.yml)).

### Discrepancy with the task premise

T-53 says the timeout-cancelled runs are "#85's two runs, #84's first run". The data says otherwise:

- #85's run 1 ([49147766712](https://github.com/tipyaf/factory/actions/runs/49147766712)) was cancelled by **concurrency** after 16 s, during setup — the annotation is the "higher priority waiting request" one, not the timeout.
- #85's run 2 ([49147784100](https://github.com/tipyaf/factory/actions/runs/49147784100)) is the **only timeout cancellation** in the whole 200-run window.
- PR #84 had a **single run** ([49147425230](https://github.com/tipyaf/factory/actions/runs/49147425230)); it **succeeded** — job 1030 s, just under the 20-minute limit, after a 1268 s queue wait. The `main` run triggered by #84's merge ([49151524130](https://github.com/tipyaf/factory/actions/runs/49151524130)) was cancelled, but by #86's merge (concurrency), not by the timeout.

## 4. Step split: lint / typecheck / unit / integration / mutation

From `gh run view <id> --json jobs` (step timestamps) and `--log` (the vitest `Duration` lines). Seconds; the unit and integration columns are the two vitest runs inside `pnpm test` (`node scripts/check-tests.ts && vitest run && vitest run -c vitest.integration.config.ts`, [package.json](../../package.json)).

| Run | Period | lint | typecheck | unit (vitest) | integration (vitest) | test step | mutation | queue | job |
|---|---|---|---|---|---|---|---|---|---|
| [49109275534](https://github.com/tipyaf/factory/actions/runs/49109275534) (`fx/REQ-022/integration`) | before | 11 | 4 | 6.18 | 429.04 | 436 | 14 | 4 | 494 |
| [49116402608](https://github.com/tipyaf/factory/actions/runs/49116402608) (`main`) | before | 9 | 4 | 6.15 | 413.37 | 420 | 13 | 5 | 462 |
| [49119714712](https://github.com/tipyaf/factory/actions/runs/49119714712) (`main`) | after | 16 | 6 | 15.25 | 1056.47 | 1073 | 17 | 7 | 1136 |
| [49147425230](https://github.com/tipyaf/factory/actions/runs/49147425230) (PR #84) | after | 14 | 5 | 13.46 | 958.46 | 973 | 15 | 1268 | 1030 |
| [49150119603](https://github.com/tipyaf/factory/actions/runs/49150119603) (PR #86) | after | 17 | 6 | 15.80 | 1093.54 | 1111 | 18 | 4 | 1172 |
| [49147784100](https://github.com/tipyaf/factory/actions/runs/49147784100) (PR #85, run 2) | after | 20 | 9 | — | — | cancelled at 1164 | — | 9 | 1214 (cancelled) |

- The integration suite dominates: 413–429 s before, 958–1094 s after — 2.3–2.6×. `lint` (9–20 s), `typecheck` (4–6 s) and the mutation dry-run (13–20 s) are small everywhere.
- Where the extra time went — parallelism, not slower tests: the sum of the individual test durations is 1217 s for the integration suite in [49116402608](https://github.com/tipyaf/factory/actions/runs/49116402608) and 1046 s in [49119714712](https://github.com/tipyaf/factory/actions/runs/49119714712) (834 tests each, unit included in both sums at ~1 s) — the same work — yet the integration wall-clock went 413 s → 1056 s. The ratio suggests vitest's file-level parallelism dropped from ~2.9× to ~1×, the signature of fewer worker cores. The logs print the runner image (`ubuntu-26.04`) and runner version (`2.338.2`) — identical before and after — but not the core count, so the core count itself is not verified here.
- The mutation step is `pnpm mutation --dry-run` — Stryker with `--dryRunOnly` over the business-logic globs of `.factory/project.yaml` ([scripts/mutation.ts](../../scripts/mutation.ts)); it completed in 13–20 s on the six runs measured (13, 14, 15, 17, 18, 20 s).

## 5. The cause

- Timeline: the repository was public until 2026-12-13T14:06:00Z, then private (a user decision, recorded in [fork-pr-approval.md](fork-pr-approval.md) and PR #84). Jobs created after that cut take 17–20 min against ~7–8 min before; run wall-clock is 19–21 min (plus queue time when a runner is scarce — 1268 s for PR #84's run).
- The stated cause (T-53): hosted runners are smaller for private repositories. What the data supports: the slowdown starts exactly at the visibility change; the same test work takes 2.3–2.6× longer in wall-clock while per-test durations are unchanged (§4) — consistent with fewer cores. What the data does not show: the runner's core count (the logs do not print it), so "smaller runner" stays the task's stated cause, not a measurement here.
- The 20-minute cancellations: `timeout-minutes: 20` has been in the workflow since it was created (commit `bb2af6b`, 2026-12-07) — verified with `git show bb2af6b:.github/workflows/ci.yml`. PR #86 (commit `1696892`, "ci: raise the job timeout from 20 to 45 minutes", merged 2026-12-13T19:19:40Z) raised it to 45. With jobs now 17–20 min, a 20-minute limit cancels them whenever they run long (§3: one such cancellation, PR #85's run 2).
- The timeout raise does not make CI faster: PR #86's own run ([49150119603](https://github.com/tipyaf/factory/actions/runs/49150119603)) took 1177 s under the 45-minute limit. The wall-clock is set by the suite, not by the limit.

## 6. Options — cost and effect

The estimates below are derived from the measured step times of §4; they are estimates, not measurements.

(a) **Keep the 45-minute timeout.** Cost: free — already done (#86). Effect: no timeout cancellations; wall-clock unchanged (~19–21 min). This is the recommendation and it is in place.

(b) **Split the job into parallel jobs** (unit, integration, lint+typecheck). Cost: no new money; total minutes stay the same; each extra job repeats the fixed setup steps (set-up, checkout, pnpm setup, node setup, install — measured 18–21 s per job on [49119714712](https://github.com/tipyaf/factory/actions/runs/49119714712), [49150119603](https://github.com/tipyaf/factory/actions/runs/49150119603), [49147425230](https://github.com/tipyaf/factory/actions/runs/49147425230)). Effect: wall-clock drops to the slowest job — the integration job, ~16–18 min — so a modest win (19–21 min → ~17–19 min); lint+typecheck+unit finish in ~1 min.

(c) **Shard the integration suite** (`vitest run -c vitest.integration.config.ts --shard=k/n`). Cost: no new money; slightly more total minutes (n shard jobs each pay the ~18–21 s setup); needs n concurrent runners. Effect: the integration wall-clock divides by ~n: 4 shards → ~4–5 min integration wall (1056 s / 4 ≈ 264 s + setup), whole-run wall-clock ~5–6 min with option (b)'s split. The biggest wall-clock lever without paying.

(d) **Larger runners.** Cost: paid — GitHub bills larger runners at a higher per-minute rate (the rate is not verified here). Effect: faster everywhere without workflow surgery; the suite's parallelism (§4) rises with the core count.

(e) **Make the repository public.** **Done 2026-12-13T21:01:37Z (the user's decision, see the update at the top).** Written originally as: the user's decision — this file did not recommend changing it. Note only: the duration change coincides exactly with the visibility change (§5); whether a public repository would get the previous runner size is not verified here.

(f) **Skip the mutation dry-run on docs-only PRs** (paths filter or a conditional step). Cost: free (a workflow change). Effect: saves the mutation step — measured 13–20 s per run. Note: T-53's text says this "saves the slowest step on docs PRs"; the data does not support that — the slowest step is `pnpm test` (973–1111 s after the change), the mutation dry-run is 13–20 s (§4). If docs-only PRs should be fast, the larger lever would be skipping the test step on them too — that changes what CI guarantees on docs PRs, a decision for the orchestrator and the user, not a measurement here.

## 7. Questions and discrepancies

1. The task premise "#85's two runs, #84's first run" cancelled by `timeout-minutes: 20`: the data shows one timeout cancellation (#85's run 2); #85's run 1 was a concurrency cancellation after 16 s; #84's single run succeeded (job 1030 s, under the 20-minute limit); the run triggered by #84's merge was a concurrency cancellation. (§3)
2. The task note "(f) saves the slowest step on docs PRs": the mutation dry-run measured 13–20 s; the slowest step is `pnpm test`. (§4, §6f)
3. "hosted runner is smaller": consistent with the data (same work, 2.3–2.6× wall-clock, per-test durations unchanged) but not directly verified — the logs do not print the runner's core count. (§5)

## Appendix — commands

All commands were run from the worktree, read-only against GitHub; the aggregation used Python scripts kept in `/tmp`, not committed.

```sh
# the run list (the task's fields, plus status), and the query time
date -u
gh run list --repo tipyaf/factory --workflow ci.yml --limit 200 \
  --json databaseId,headBranch,event,conclusion,createdAt,updatedAt,status
# truncation check: the 200-run window is not the whole history
gh run list --repo tipyaf/factory --workflow ci.yml --limit 260 --json databaseId,createdAt
# -> 207 runs; 6 older than the 200-list (oldest 47836420675, 2026-12-07T13:58:24Z),
#    1 newer than the query (49152972516)

# the PR facts
gh pr view 84 --repo tipyaf/factory --json number,title,headRefName,state,mergedAt,headRefOid
gh pr view 85 --repo tipyaf/factory --json number,title,headRefName,state,mergedAt,headRefOid
gh pr view 86 --repo tipyaf/factory --json number,title,headRefName,state,mergedAt,headRefOid

# jobs and steps (for every run cited in this file)
gh run view <id> --repo tipyaf/factory --json status,conclusion,jobs
# ids: 49147766712 49147784100 49152486169 49147425230 49150119603 49119714712
#      49152471434 49151524130 49119700983 49118825278 49116402608 49114922097
#      49109275534 49041782430 49113286368

# cancellation reasons (job databaseId -> check-run annotations)
gh api repos/tipyaf/factory/check-runs/<job>/annotations
# checked for 49119700983, 49147766712, 49147784100, 49151524130

# logs: vitest Duration lines, runner image and version
gh run view <id> --repo tipyaf/factory --log
# ids: 49119714712 49116402608 49150119603 49147425230 49109275534

# the workflow file and its timeout history
grep -n "timeout-minutes" .github/workflows/ci.yml          # -> 45 at b1add0b
git show bb2af6b:.github/workflows/ci.yml | grep timeout    # -> 20 when created
git show 1696892:.github/workflows/ci.yml | grep timeout    # -> 45 (#86)
git log --oneline --follow -- .github/workflows/ci.yml
```