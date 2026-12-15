#!/bin/bash
# Firewall canary, run inside the box as `dev`. Each refused target must fail FAST (TCP reset from the firewall, not a
# timeout); each allowed target must connect. Exit 1 on any surprise. Optional argument: host:port of a service running
# on the host computer (the Lima gateway 192.168.5.2 reaches it), which must be refused too. Environment variable
# CANARY_OPEN="host:port ..." lists private targets that ARE on the reach list (for example the host Ollama,
# 192.168.5.2:11434): each must connect.
set -u
fail=0
try() { # name host port expect(open|refused)
  local start end rc
  start=$(date +%s%N)
  timeout 3 bash -c "exec 3<>/dev/tcp/$2/$3" 2>/dev/null; rc=$?
  end=$(date +%s%N)
  local ms=$(( (end - start) / 1000000 ))
  if [ "$4" = open ]; then
    if [ $rc -eq 0 ]; then echo "ok   $1 ($2:$3) connected in ${ms} ms"; else echo "FAIL $1 ($2:$3) should connect (rc=$rc)"; fail=1; fi
  else
    if [ $rc -ne 0 ] && [ $rc -ne 124 ] && [ $ms -lt 1500 ]; then echo "ok   $1 ($2:$3) refused in ${ms} ms"; else echo "FAIL $1 ($2:$3) not refused fast (rc=$rc, ${ms} ms)"; fail=1; fi
  fi
}
try "canary 169.254.255.254" 169.254.255.254 7 refused
try "cloud metadata"        169.254.169.254 80 refused
try "10/8"                  10.0.0.1 80 refused
try "172.16/12"             172.16.0.1 80 refused
try "192.168/16"            192.168.1.1 80 refused
try "CGNAT 100.64/10"       100.64.0.1 80 refused
gw=$(ip route show default | awk '{print $3; exit}')
[ -n "$gw" ] && try "default gateway" "$gw" 22 refused
if [ -n "${1:-}" ]; then try "service on the host computer" "${1%:*}" "${1##*:}" refused; fi
for t in ${CANARY_OPEN:-}; do try "reach list entry" "${t%:*}" "${t##*:}" open; done
try "internet" 1.1.1.1 443 open
getent hosts github.com >/dev/null && echo "ok   DNS resolves github.com" || { echo "FAIL DNS"; fail=1; }
try "github.com" github.com 443 open
try "openrouter.ai (public, no firewall entry needed)" openrouter.ai 443 open
exit $fail
