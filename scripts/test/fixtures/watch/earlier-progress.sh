#!/bin/sh
# For watch-run.test.ts: leaves the progress file that an earlier watcher of this pid would have left, then becomes the
# watcher ($FX_TEST_NODE runs $FX_TEST_WATCHER). The watched command says which progress file it was given.
echo '{"filesTotal":9,"filesDone":5,"testsEnded":40,"running":["old.test.ts"]}' > "$TMPDIR/fx-watch-progress-$$.json"
exec "$FX_TEST_NODE" "$FX_TEST_WATCHER" --no-owner --record "$TMPDIR/record.jsonl" --interval-s 0.2 -- \
  sh -c 'printf %s "$FX_WATCH_PROGRESS" > "$TMPDIR/named"; echo "{}" > "$FX_WATCH_PROGRESS.part"; sleep 1'
