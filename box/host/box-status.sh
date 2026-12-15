#!/bin/bash
# Show the state of the factory box: recipe version, firewall, sandbox prerequisites.
set -euo pipefail
name="${FACTORY_BOX_NAME:-factory}"
limactl shell "$name" bash -s <<'INNER'
echo "recipe version : $(cat /var/lib/factory-box/recipe-version 2>/dev/null || echo none)"
echo "firewall       : $(systemctl is-active factory-box-firewall 2>/dev/null)"
echo "node           : $(node --version 2>/dev/null)"
echo "claude code    : $(claude --version 2>/dev/null)"
echo "bwrap          : $(bwrap --version 2>/dev/null)"
echo "userns (bwrap) : $(bwrap --ro-bind / / true 2>&1 >/dev/null && echo ok || echo FAIL)"
echo "sudo for dev   : $(sudo -n true 2>/dev/null && echo YES-BAD || echo no)"
INNER
