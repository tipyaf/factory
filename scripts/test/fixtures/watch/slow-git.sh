#!/bin/sh
# For watch-run.test.ts: a git that answers late. $FX_TEST_GIT is the real one.
sleep 2.5
exec "$FX_TEST_GIT" "$@"
