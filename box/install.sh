#!/bin/bash
# Factory box recipe (ADR-0071). Runs as root, on Ubuntu 24.04, at every boot (Lima system provision) or by hand on a VPS.
# Idempotent: each step checks before it changes anything; run again to repair or update. Versions come from versions.env,
# which box-up.sh puts in front of this file (RECIPE_VERSION, NODE_VERSION, ...).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

[ "$(id -u)" = 0 ] || { echo "install.sh must run as root" >&2; exit 1; }
BOX_USER="${BOX_USER:-dev}"
STATE=/var/lib/factory-box
CONF=/etc/factory-box
mkdir -p "$STATE" "$CONF"
case "$(uname -m)" in
  aarch64) ARCH=ARM64; NODE_ARCH=arm64; CC_ARCH=arm64; GL_ARCH=arm64 ;;
  x86_64) ARCH=X64; NODE_ARCH=x64; CC_ARCH=x64; GL_ARCH=x64 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
log() { echo "[factory-box] $*"; }
sha_of() { eval "echo \${$1_$ARCH}"; }
fetch_checked() { # url sha256 out
  curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum --check --strict - >/dev/null || { echo "checksum mismatch for $1" >&2; rm -f "$3"; exit 1; }
}

# 1. Packages ---------------------------------------------------------------------------
want_pkgs="ca-certificates curl git gh jq xz-utils unzip build-essential python3 ripgrep nftables bubblewrap socat uidmap podman slirp4netns passt openssh-server apparmor apparmor-utils dbus-user-session"
# shellcheck disable=SC2086
if ! dpkg -s $want_pkgs >/dev/null 2>&1; then
  log "apt: installing packages"
  apt-get update -qq
  # shellcheck disable=SC2086
  apt-get install -y -qq --no-install-recommends $want_pkgs
fi

# 2. Node, pnpm, gitleaks, Claude Code: pinned, checksummed, no installer script -------------------
if [ ! -x "/opt/node-v$NODE_VERSION/bin/node" ]; then
  log "node $NODE_VERSION"
  tmp=$(mktemp -d); f="node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
  fetch_checked "https://nodejs.org/dist/v$NODE_VERSION/$f" "$(sha_of NODE_SHA256)" "$tmp/$f"
  tar -xJf "$tmp/$f" -C "$tmp"
  rm -rf "/opt/node-v$NODE_VERSION"; mv "$tmp/node-v$NODE_VERSION-linux-$NODE_ARCH" "/opt/node-v$NODE_VERSION"; rm -rf "$tmp"
fi
for b in node npm npx; do ln -sf "/opt/node-v$NODE_VERSION/bin/$b" "/usr/local/bin/$b"; done
if [ "$(/usr/local/bin/pnpm --version 2>/dev/null || true)" != "$PNPM_VERSION" ]; then
  log "pnpm $PNPM_VERSION"
  /usr/local/bin/npm install -g --silent "pnpm@$PNPM_VERSION"
  ln -sf "/opt/node-v$NODE_VERSION/bin/pnpm" /usr/local/bin/pnpm
fi
if ! gitleaks version 2>/dev/null | grep -q "$GITLEAKS_VERSION"; then
  log "gitleaks $GITLEAKS_VERSION"
  tmp=$(mktemp -d); f="gitleaks_${GITLEAKS_VERSION}_linux_${GL_ARCH}.tar.gz"
  fetch_checked "https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS_VERSION/$f" "$(sha_of GITLEAKS_SHA256)" "$tmp/$f"
  tar -xzf "$tmp/$f" -C "$tmp" gitleaks; install -m 0755 "$tmp/gitleaks" /usr/local/bin/gitleaks; rm -rf "$tmp"
fi
if ! claude --version 2>/dev/null | grep -q "^$CLAUDE_CODE_VERSION "; then
  log "claude code $CLAUDE_CODE_VERSION"
  tmp=$(mktemp -d)
  fetch_checked "https://downloads.claude.ai/claude-code-releases/$CLAUDE_CODE_VERSION/linux-$CC_ARCH/claude" "$(sha_of CLAUDE_CODE_SHA256)" "$tmp/claude"
  install -m 0755 "$tmp/claude" /usr/local/bin/claude; rm -rf "$tmp"
fi
# root-owned binary: the box user cannot update it; the recipe does
printf 'export DISABLE_AUTOUPDATER=1\n' > /etc/profile.d/factory-box.sh

# 3. User `dev`, no sudo ------------------------------------------------------------------------
id "$BOX_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$BOX_USER"
for g in sudo admin lxd docker; do
  if getent group "$g" >/dev/null; then gpasswd -d "$BOX_USER" "$g" >/dev/null 2>&1 || true; fi
done
rm -f /etc/sudoers.d/90-cloud-init-users /etc/sudoers.d/90-lima-users "/etc/sudoers.d/$BOX_USER"
grep -q "^$BOX_USER:" /etc/subuid || usermod --add-subuids 100000-165535 --add-subgids 100000-165535 "$BOX_USER"
loginctl enable-linger "$BOX_USER" >/dev/null 2>&1 || true

# 4. SSH: key only, box user only -----------------------------------------------------------------
cat > /etc/ssh/sshd_config.d/10-factory-box.conf <<'BOXEOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
AllowUsers dev
BOXEOF
if sshd -t; then systemctl reload ssh 2>/dev/null || true; fi

# 5. AppArmor: let bubblewrap create user namespaces (Ubuntu 24.04 restricts them) ----------------------
# Narrowest fix: one profile for /usr/bin/bwrap, otherwise unconfined, allowing `userns`. The sysctl
# kernel.apparmor_restrict_unprivileged_userns stays 1 for every other program.
cat > /etc/apparmor.d/factory-bwrap <<'BOXEOF'
abi <abi/4.0>,
include <tunables/global>
profile factory-bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
BOXEOF
apparmor_parser -r /etc/apparmor.d/factory-bwrap

# 6. Firewall (wall 1): nftables, applied as root at every boot; the box user cannot change it -----------
# Reach list: one `host:port` per line, resolved when the firewall is applied. The host computer owns it:
# box-up.sh passes ~/.config/factory-box/reach.list in REACH_LIST; on a VPS edit /etc/factory-box/reach.list as root.
touch "$CONF/reach.list"
if [ -n "${REACH_LIST+x}" ]; then printf '%s\n' "$REACH_LIST" > "$CONF/reach.list"; fi
# Boot base (fail closed): nftables rules do not survive a reboot, and the full firewall below loads only after the
# network is up. This static table is loaded first (before network-pre.target): output is dropped except loopback,
# replies, DHCP and DNS (DNS is needed to resolve reach-list names); SSH in is allowed. The full firewall replaces it in
# one atomic transaction, so if the full firewall fails to load, this table stays and egress stays closed.
cat > /usr/local/sbin/factory-box-firewall-base <<'BOXEOF'
#!/bin/bash
set -euo pipefail
nft -f - <<'NFTEOF'
table inet factory_box_base
delete table inet factory_box_base
table inet factory_box_base {
  chain out {
    type filter hook output priority -10; policy drop;
    oifname "lo" accept
    ct state established,related accept
    udp sport 68 udp dport 67 accept
    meta l4proto { udp, tcp } th dport 53 accept
    meta l4proto ipv6-icmp accept
  }
  chain in {
    type filter hook input priority -10; policy drop;
    iifname "lo" accept
    ct state established,related accept
    tcp dport 22 accept
    udp sport 67 udp dport 68 accept
    meta l4proto ipv6-icmp accept
  }
}
NFTEOF
BOXEOF
chmod 0755 /usr/local/sbin/factory-box-firewall-base
cat > /etc/systemd/system/factory-box-firewall-base.service <<'BOXEOF'
[Unit]
Description=Factory box firewall, boot base (fail closed)
DefaultDependencies=no
Before=network-pre.target
Wants=network-pre.target
After=local-fs.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/factory-box-firewall-base

[Install]
WantedBy=sysinit.target
BOXEOF
cat > /usr/local/sbin/factory-box-firewall <<'BOXEOF'
#!/bin/bash
# Output: private ranges, link-local and cloud metadata, CGNAT, multicast, reserved refused (TCP reset at once, so a
# canary connect fails fast); DNS to the configured resolvers and DHCP allowed; internet allowed.
set -euo pipefail
reach=""
while IFS= read -r line; do
  line="${line%%#*}"; line="$(echo "$line" | tr -d '[:space:]')"; [ -n "$line" ] || continue
  # A bad line is skipped with a log line: it must not break the nft syntax (a failed load must never open egress).
  if ! [[ "$line" =~ ^[A-Za-z0-9.-]+:[0-9]{1,5}$ ]]; then logger -t factory-box-firewall "skipped bad reach-list line: $line"; continue; fi
  h="${line%:*}"; p="${line##*:}"
  for ip in $(getent ahostsv4 "$h" | awk '{print $1}' | sort -u); do reach="$reach${reach:+, }$ip . $p"; done
done < /etc/factory-box/reach.list
resolvers=$(awk '/^nameserver/{print $2}' /run/systemd/resolve/resolv.conf 2>/dev/null | grep -E '^[0-9.]+$' | sort -u | paste -sd, - || true)
[ -n "$resolvers" ] || resolvers="127.0.0.53"
priv4="10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10, 224.0.0.0/4, 240.0.0.0/4"
priv6="fc00::/7, fe80::/10, ff00::/8"
nft -f - <<NFTEOF
table inet factory_box_base
delete table inet factory_box_base
table inet factory_box
delete table inet factory_box
table inet factory_box {
  set reach4 { type ipv4_addr . inet_service; ${reach:+elements = { $reach \}} }
  chain out {
    type filter hook output priority 0; policy accept;
    oifname "lo" accept
    ct state established,related accept
    udp sport 68 udp dport 67 accept
    ip daddr { $resolvers } meta l4proto { udp, tcp } th dport 53 accept
    ip daddr . tcp dport @reach4 accept
    ip daddr { $priv4 } meta l4proto tcp counter reject with tcp reset
    ip daddr { $priv4 } counter reject with icmp type admin-prohibited
    meta nfproto ipv6 ip6 daddr { $priv6 } meta l4proto != ipv6-icmp meta l4proto tcp counter reject with tcp reset
    meta nfproto ipv6 ip6 daddr { $priv6 } meta l4proto != ipv6-icmp counter reject with icmpv6 type admin-prohibited
  }
  chain in {
    type filter hook input priority 0; policy drop;
    iifname "lo" accept
    ct state established,related accept
    tcp dport 22 accept
    udp sport 67 udp dport 68 accept
    icmp type echo-request accept
    meta l4proto ipv6-icmp accept
  }
}
NFTEOF
mkdir -p /run/factory-box
BOXEOF
chmod 0755 /usr/local/sbin/factory-box-firewall
cat > /etc/systemd/system/factory-box-firewall.service <<'BOXEOF'
[Unit]
Description=Factory box firewall (wall 1)
After=network-online.target systemd-resolved.service
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/factory-box-firewall

[Install]
WantedBy=multi-user.target
BOXEOF
systemctl daemon-reload
systemctl enable factory-box-firewall-base.service factory-box-firewall.service >/dev/null 2>&1
systemctl restart factory-box-firewall.service

# 7. Record ------------------------------------------------------------------------------------------
echo "$RECIPE_VERSION" > "$STATE/recipe-version"
log "recipe version $RECIPE_VERSION applied"
