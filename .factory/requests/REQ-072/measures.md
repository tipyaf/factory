# REQ-072: measures after the build

Kept beside [request.md](request.md), not in it: the gates keep a fingerprint of that file, and an edit after the gates makes them stale.

**Known limit: the time of the commands.** Measured on 2026-12-26 on the records of this repository (8574 records, 65 requests), on a MacBook on battery with no other heavy work: `core import` 0.8 s, `core usage` 12.6 s, `core alerts` 12.7 s, `core errors` 20.1 s, `core errors --by-model` 12.4 s. The likely cause, read in the code and not profiled: the facts of a request are read from the main commit, and each spec file starts git three times. The time grows with the number of requests. One git process for all the files (`git cat-file --batch`) should remove most of it; that is a follow-up, not a part of this lot.

Corrected on 2027-01-01 (lot 3.32): the facts of a request take one `git ls-tree` and one `git cat-file --batch`, whatever its number of files (one more for each 64 MiB of text). Measured that day on the records of this repository (10959 records, 90 requests), on the same Mac under heavy load from other work: `core usage` took 27.2 s of processor time before and 2.9 s after (39 s and 4 to 6 s on the clock), with the same output, byte for byte. The load makes the clock times of the two days not comparable.

Measured on 2026-12-26, with the six stories and ten tests by hand (`packages/core/test/unit/rules/ledger-edges.test.ts`):

| Tests | Score | On covered code only | Survived | No unit test reaches it |
|---|---|---|---|---|
| Before the first build | 62.56 % | 86.81 % | 243 | 714 |
| After the six stories | 66.04 % | 85.90 % | 453 | 966 |
| With the ten tests | 70.33 % | 89.66 % | 339 | 901 |

The rule of [request.md](request.md) ("Mutation score of the core rules") did not hold. Before the build, 85 mutants of `boundary.ts` survived; every one of them had to be killed by the stories, which change that file, and the stories killed 1. The ten tests killed 26 more, so 58 of the 85 still survive, with 26 others in the code that the stories added. In `ledger.ts`, a new file, the ten tests bring the survivors from 46 to 29. No more tests are written by hand in this lot.

All 339 survivors go to lot 3.11. In files that this lot adds or changes, 181: `boundary.ts` 84, `alerts.ts` 43, `ledger.ts` 29, `groups.ts` 11, `model-errors.ts` 8, `usage.ts` 5, `copy.ts` 1. In the other files, 158: `migrations.ts` 48, `data-path.ts` 20, `inputs.ts` 15, `responses.ts` 14, `routes.ts` 13, `sources.ts` 13, `status.ts` 11, `live.ts` 9, `events.ts` 6, `compare.ts` 5, `socket.ts` 3, `limits.ts` 1. The `stryker` command in [request.md](request.md) lists each one.
