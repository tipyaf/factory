#!/bin/bash
# Ask the factory box to check one commit (REQ-048, "CI in the box"): drops an empty file named after the sha in the
# box's spool (/var/spool/factory-ci, owner ci, group dev, mode 0730). The path unit factory-ci.path then starts
# factory-ci.service, which runs `fx box ci <sha>` as the user `ci` and posts the status `factory-box/gate`.
# Usage: box/host/box-ci.sh <sha>   (the full 40-character lowercase hex sha of a pushed branch commit)
set -euo pipefail
name="${FACTORY_BOX_NAME:-factory}"
command -v limactl >/dev/null || { echo "limactl not found. Mac: brew install lima" >&2; exit 1; }
sha_re='^[0-9a-f]{40}$'
if [ $# -ne 1 ] || ! [[ $1 =~ $sha_re ]]; then
  echo "usage: box/host/box-ci.sh <sha>  (40 lowercase hex characters; nothing was sent)" >&2; exit 2
fi
sha="$1"
limactl shell "$name" touch "/var/spool/factory-ci/$sha"
echo "box '$name': check of $sha queued. Its record: /var/lib/factory-ci-results/$sha.jsonl in the box; the output of a check that did not pass: $sha.<check>.log beside it."
