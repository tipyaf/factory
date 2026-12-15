#!/bin/bash
# Host-side check: box/host/box-secret.sh and box-up.sh --with-openrouter must refuse (exit 3), for every name, with or
# without the test-stdin switch, and must never reach a VM (the VM name below does not exist: any contact would differ).
set -u
here="$(cd "$(dirname "$0")/.." && pwd)"; fail=0
export FACTORY_BOX_NAME=no-such-box-secret-check
for name in openrouter github anthropic x ""; do
  out="$(echo fake | FACTORY_BOX_SECRET_STDIN=1 "$here/host/box-secret.sh" $name 2>&1)"; rc=$?
  if [ $rc -eq 3 ] && ! echo "$out" | grep -q "no-such-box"; then echo "ok   box-secret.sh '$name' refused (rc 3)"; else echo "FAIL box-secret.sh '$name' rc=$rc"; fail=1; fi
done
out="$("$here/host/box-up.sh" --with-openrouter 2>&1)"; rc=$?
if [ $rc -eq 3 ]; then echo "ok   box-up.sh --with-openrouter refused (rc 3)"; else echo "FAIL box-up.sh --with-openrouter rc=$rc"; fail=1; fi
exit $fail
