#!/bin/bash
# Runner canary of REQ-048 ("CI in the box"), run inside the box as `dev`: the token of `fx box ci` stays out of `dev`'s
# reach, the runner user and its folders have the expected owners and modes, and the unit factory-ci.service has the
# expected limits. One line per check (ok/FAIL); exit 1 on any failure. The token file itself is checked by the recipe's
# root canaries (`dev` cannot search the secrets folder, so a check of the file as `dev` would see nothing).
# Usage: limactl copy box/tests/runner-check.sh factory:/home/dev/runner-check.sh
#        limactl shell factory bash /home/dev/runner-check.sh
set -u
fail=0
if [ "$(id -un)" != dev ]; then echo "FAIL run this as dev (now: $(id -un))"; exit 2; fi
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
is() { # name expected actual
  if [ "$3" = "$2" ]; then ok "$1: $3"; else bad "$1: expected '$2', got '$3'"; fi
}
no_named_acl() { # name path: getfacl -cp shows no named user: or group: entry
  local out
  if ! out="$(getfacl -cp "$2" 2>&1)"; then bad "$1: getfacl failed: $out"; return; fi
  if printf '%s\n' "$out" | grep -Eq '^(user|group):[^:]+:'; then bad "$1: named ACL entry: $(printf '%s\n' "$out" | grep -E '^(user|group):[^:]+:' | tr '\n' ' ')"
  else ok "$1: no named user: or group: entry"; fi
}

# The token file: `dev` cannot read it. Only the error is captured; standard output goes to /dev/null, so nothing of the
# file is ever printed, even if the read succeeded.
err="$(LC_ALL=C cat /etc/factory-box/secrets/status-token 2>&1 >/dev/null)"; rc=$?
if [ $rc -ne 0 ] && printf '%s' "$err" | grep -q 'Permission denied'; then ok "cat status-token as dev: Permission denied"
else bad "cat status-token as dev: expected 'Permission denied', got rc=$rc '$err'"; fi

# Users and groups.
is "id -nG ci" "ci factory-ci" "$(id -nG ci 2>&1)"
dev_groups=" $(id -nG dev 2>&1) "
for g in factory-ci adm systemd-journal tty; do
  case "$dev_groups" in *" $g "*) bad "id -nG dev holds $g" ;; *) ok "id -nG dev does not hold $g" ;; esac
done
is "getent group factory-ci, members" "ci" "$(getent group factory-ci | cut -d: -f4)"

# The console device that the Mac records (Lima vz: /dev/hvc0). `dev` must not write it (a forged inbox key line), and the
# group `tty` has no member. Absent on a VPS or another VM type: then there is nothing to check.
if [ -c /dev/hvc0 ]; then
  is "stat /dev/hvc0 owner and others" "root 0" "$(s=$(stat -c '%U %a' /dev/hvc0); echo "${s%% *} ${s##* }" | awk '{print $1, substr(sprintf("%04d",$2),4,1)}')"
  if ( : > /dev/hvc0 ) 2>/dev/null; then bad "dev can open /dev/hvc0 for writing"; else ok "dev cannot open /dev/hvc0 for writing"; fi
  is "getent group tty, members" "" "$(getent group tty | cut -d: -f4)"
fi

# Folders.
is "stat /etc/factory-box/secrets" "root factory-ci 750" "$(stat -c '%U %G %a' /etc/factory-box/secrets 2>&1)"
no_named_acl "getfacl /etc/factory-box/secrets" /etc/factory-box/secrets
is "stat /var/lib/factory-ci" "ci 700" "$(stat -c '%U %a' /var/lib/factory-ci 2>&1)"
is "stat /var/lib/factory-ci-results" "ci dev 2750" "$(stat -c '%U %G %a' /var/lib/factory-ci-results 2>&1)"
is "stat /etc/factory-box/inbox-key" "root root 700" "$(stat -c '%U %G %a' /etc/factory-box/inbox-key 2>&1)"

# Kernel settings.
is "sysctl fs.protected_hardlinks" "1" "$(sysctl -n fs.protected_hardlinks 2>&1)"
ptrace="$(sysctl -n kernel.yama.ptrace_scope 2>&1)"
if [[ $ptrace =~ ^[0-9]+$ ]] && [ "$ptrace" -ge 1 ]; then ok "sysctl kernel.yama.ptrace_scope: $ptrace (1 or more)"
else bad "sysctl kernel.yama.ptrace_scope: expected 1 or more, got '$ptrace'"; fi
if core="$(cat /proc/sys/kernel/core_pattern 2>&1)" && [ -n "$core" ] && [ "${core#|}" = "$core" ]; then ok "kernel.core_pattern does not pipe: $core"
else bad "kernel.core_pattern: expected a line not starting with '|', got '$core'"; fi
is "sysctl fs.suid_dumpable" "0" "$(sysctl -n fs.suid_dumpable 2>&1)"

# Units.
for u in factory-ci.path factory-ci.service; do
  is "$u exists (LoadState)" "loaded" "$(systemctl show -p LoadState --value "$u" 2>&1)"
done
is "factory-ci.path enabled" "enabled" "$(systemctl is-enabled factory-ci.path 2>&1)"
# The service has no [Install]: only the path unit starts it, so boot never waits for a run.
is "factory-ci.service static (not enabled)" "static" "$(systemctl is-enabled factory-ci.service 2>&1)"
svc=factory-ci.service
families="$(systemctl show -p RestrictAddressFamilies --value "$svc" 2>&1 | tr ' ' '\n' | sed '/^$/d' | sort | tr '\n' ' ')"
is "$svc RestrictAddressFamilies (sorted)" "AF_INET AF_INET6 AF_NETLINK AF_UNIX " "$families"
is "$svc UMask" "0077" "$(systemctl show -p UMask --value "$svc" 2>&1)"
is "$svc LimitCORE" "0" "$(systemctl show -p LimitCORE --value "$svc" 2>&1)"
is "$svc TimeoutStartUSec" "1h 22min" "$(systemctl show -p TimeoutStartUSec --value "$svc" 2>&1)"
is "$svc Environment" "" "$(systemctl show -p Environment --value "$svc" 2>&1)"

if [ $fail -eq 0 ]; then echo "PASS: every runner check holds"; else echo "FAIL: at least one runner check failed"; fi
exit $fail
