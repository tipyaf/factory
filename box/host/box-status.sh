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
echo "ollama (host) : $(curl -s -m3 -o /dev/null -w '%{http_code} in %{time_total}s' http://192.168.5.2:11434/api/tags 2>/dev/null | grep -q '^200' && curl -s -m3 -o /dev/null -w '%{http_code} in %{time_total}s' http://192.168.5.2:11434/api/tags || echo 'not reachable (option off, Ollama not running, or not on the reach list)')"
echo "openrouter     : $(curl -s -m5 -o /dev/null -w '%{http_code} in %{time_total}s' https://openrouter.ai/api/v1/models 2>/dev/null || echo 'not reachable')"
echo "openrouter key : $([ -s "$HOME/.config/factory-box/secrets/openrouter.key" ] && echo present || echo 'not set')"
echo "sudo for dev   : $(sudo -n true 2>/dev/null && echo YES-BAD || echo no)"
INNER
