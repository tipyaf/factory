# Probe of REQ-087 and REQ-088

2026-12-30, macOS (Darwin 27.2.0), Node 26.14.0, `node:sqlite` with SQLite 3.54.1. A throwaway database with the settings of `packages/core/src/db/database.ts` that matter here (`defensive`, `trusted_schema = 0`, WAL). Nothing installed, no test suite, no model call, 0 USD.

The table had three triggers: an insert must carry the next id and the hash of the last row, an update is refused, and the deletion of a row younger than 13 months is refused (`strftime(…, 'now', '-13 months')` in the trigger).

| Case | What was seen |
|---|---|
| Insert with the next id and the right previous hash | accepted |
| Insert with a wrong previous hash, a gap in the ids, or no id | refused by the trigger (code 1811) |
| `INSERT OR REPLACE` on a held id, and `ON CONFLICT DO UPDATE` | refused. Without the insert trigger, `REPLACE` would delete the row and fire no delete trigger ([SQLite, ON CONFLICT](https://www.sqlite.org/lang_conflict.html)) |
| `UPDATE`; `DELETE` of every row; `DELETE` of a young row | refused, nothing changed |
| `DELETE` of a row older than 13 months | accepted |
| `serialize()` while 37 kB of the write-ahead log are not in the main file | the image holds the row that is only in the log; no new file in the folder |
| `serialize()` while another connection holds the write lock | works |
| `deserialize()` of that image | refused, code 14: the image says WAL, which a database in memory cannot use ([SQLite, deserialize](https://www.sqlite.org/c3ref/deserialize.html)) |
| The same with bytes 18 and 19 of the image set to 1 | opens; the last row is there, `integrity_check` is `ok`, `foreign_key_check` is empty |
| The same image cut by one page | refused, code 11 |

`serialize()` and `deserialize()` exist in Node since 26.1.0; `node:sqlite` is a release candidate (stability 1.2) ([Node](https://nodejs.org/api/sqlite.html)).

## Not measured

The package `age-encryption` (not installed), and whether a file it makes opens with the `age` program. Linux. A database of a real size. A backup folder on a network disk or in a synchronised folder.
