#!/bin/bash
# Factory box recipe (ADR-0071). Runs as root, on Ubuntu 24.04, at every boot (Lima system provision) or by hand on a VPS.
# Idempotent: each step checks before it changes anything; run again to repair or update. Versions come from versions.env,
# which box-up.sh puts in front of this file (RECIPE_VERSION, NODE_VERSION, ...). box-up.sh --status-token also writes
# STATUS_TOKEN_SHA256 there (REQ-048); without it no token is installed from the inbox.
# Never run this file under `set -x`: the provision's output is kept by cloud-init in the box, and the lines of the console
# functions below go to the device the host records (/dev/hvc0 on Lima vz; /dev/console is tty1 there, not recorded).
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

[ "$(id -u)" = 0 ] || { echo "install.sh must run as root" >&2; exit 1; }
BOX_USER="${BOX_USER:-dev}"
STATE=/var/lib/factory-box
CONF=/etc/factory-box
SSHD_CONF=/etc/ssh/sshd_config.d/10-factory-box.conf
case "$(uname -m)" in
  aarch64) ARCH=ARM64; NODE_ARCH=arm64; CC_ARCH=arm64; GL_ARCH=arm64 ;;
  x86_64) ARCH=X64; NODE_ARCH=x64; CC_ARCH=x64; GL_ARCH=x64 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
last_step=start
log() { last_step="$*"; echo "[factory-box] $*"; }
sha_of() { eval "echo \${$1_$ARCH}"; }
fetch_checked() { # url sha256 out
  curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum --check --strict - >/dev/null || { echo "checksum mismatch for $1" >&2; rm -f "$3"; exit 1; }
}
# BEGIN console (REQ-048): the only lines that leave the box for the Mac's serial log. Tests read this block (REQ-048/S-5/AC-16).
# Lima vz records /dev/hvc0 in ~/.lima/<name>/serialv.log, and only that; /dev/console is tty1 there. So the key line and the
# evidence lines go to /dev/hvc0 when it is a character device, else to /dev/console. Never the whole output of the recipe,
# never a secret, never a `set -x` trace. A line is cut to printable ASCII (no newline, no escape), so no text a `dev` process
# chose can start a second `FACTORY-BOX-INBOX-KEY` line, and it starts after a newline (a login prompt has none).
console_dev() { # [dir]: the device the host records: hvc0 when it is a character device (never `-e`: `>` would make a file)
  local d="${1:-/dev}"
  if [ -c "$d/hvc0" ]; then printf '%s\n' "$d/hvc0"; else printf '%s\n' "$d/console"; fi
}
console_text() { # text: what is written for one line: a newline, the text cut to printable ASCII (at most 1024 characters), a newline
  local text
  text="$(printf '%s' "$1" | LC_ALL=C tr -cd '[:print:]')"; text="${text:0:1024}"
  printf '\n%s\n' "$text"
}
console_line() { # text [dir]: one line, never blocking the recipe (a short timeout, tee opens the device) nor stopping it
  local dev
  dev="$(console_dev "${2:-/dev}")"
  [ -c "$dev" ] || { echo "[factory-box] console: $dev is not a character device, line not written"; return 0; }
  console_text "$1" | timeout 5 tee "$dev" >/dev/null 2>&1 || echo "[factory-box] console: writing to $dev failed"
  return 0
}
# END console
evidence() { log "$*"; console_line "[factory-box] $*"; } # a fixed line a person reads on the Mac, in serialv.log too
canary() { # name expected actual: the recipe's own root canaries (REQ-048), logged, never any secret content
  if [ "$2" = "$3" ]; then evidence "canary $1: ok"; else evidence "canary $1: FAIL (expected '$2', got '$3')"; fi
}
# 0. The key of the box user, before any change (lot 3.17) ----------------------------------------------------
# Step 4 refuses passwords, root and every user but the box user, and step 3 takes sudo from the image's own user: where the box
# user has no key, nobody could log in again. So a machine never set up is refused here, with nothing changed. "Set up" is
# $SSHD_CONF, a file of root. Later the key is not looked at: authorized_keys belongs to the box user, so an agent could empty
# it to keep the SSH settings from being written.
# The key types that the sshd of Ubuntu 24.04 accepts by default (`sshd -T`, pubkeyacceptedalgorithms): not ssh-dss, no certificate.
ssh_key_types='ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com'
ssh_key_problem() { # why sshd would let nobody in as the box user; prints nothing when it has a good key
  local home path
  home="$(getent passwd "$BOX_USER" | cut -d: -f6)" || true
  [ -n "$home" ] || { echo "the user $BOX_USER does not exist"; return 0; }
  for path in "$home" "$home/.ssh" "$home/.ssh/authorized_keys"; do
    [ ! -L "$path" ] || { echo "$path is a link"; return 0; }
    [ -e "$path" ] || { echo "$path does not exist"; return 0; }
    # sshd ignores the keys (StrictModes) when another user owns one of these or can write in it.
    [ -n "$(find "$path" -prune \( -user root -o -user "$BOX_USER" \) ! -perm -020 ! -perm -002)" ] \
      || { echo "$path belongs to another user, or its group or others can write in it"; return 0; }
  done
  # Read as the box user, like sshd. A key with options does not count: the one that cloud images give to root closes the login.
  runuser -u "$BOX_USER" -- cat "$path" 2>/dev/null | grep -E "^($ssh_key_types)[[:blank:]]" | ssh-keygen -l -f - >/dev/null 2>&1 \
    || echo "$path holds no valid public key without options, of a type that sshd accepts, that $BOX_USER can read"
}
if [ ! -e "$SSHD_CONF" ]; then
  key_problem="$(ssh_key_problem)"
  if [ -n "$key_problem" ]; then
    evidence "recipe not started: $key_problem"
    cat >&2 <<BOXEOF
This recipe lets only the user $BOX_USER log in over SSH, with a key. Today that would lock everybody out: $key_problem.
Nothing was changed. As root, give $BOX_USER your public key (one line, from the .pub file of your computer), then run the recipe again:
  id $BOX_USER >/dev/null 2>&1 || useradd -m -s /bin/bash $BOX_USER
  install -d -m 700 -o $BOX_USER -g $BOX_USER /home/$BOX_USER/.ssh
  install -m 600 -o $BOX_USER -g $BOX_USER my-key.pub /home/$BOX_USER/.ssh/authorized_keys
BOXEOF
    exit 1
  fi
fi
# One line for the host's log when the recipe stops early: `limactl start` exits 0 then, and box-up.sh prints this line.
recipe_stopped() { # exit code
  [ "$1" = 0 ] || evidence "recipe stopped before its end: exit $1, after \"$last_step\""
}
# A line that cannot be written changes nothing else: not the exit code, nor what a trap does besides.
trap 'recipe_stopped $? || true' EXIT
mkdir -p "$STATE" "$CONF"
# The record is of the last complete provision: taken away here, written back only at the end (step 7). A provision that fails
# then leaves none and `fx box status` says the box is behind (`limactl start` exits 0 even when this script fails). The old
# one is kept beside it for the steps that compare with the previous version.
if [ -f "$STATE/recipe-version" ]; then mv -f "$STATE/recipe-version" "$STATE/recipe-version.previous"; fi
# The version that starts now, kept when this provision fails: `fx box` then still refuses to put an older recipe on a box that
# a newer one has begun to change. Written whole or not at all, and before the first change of the machine.
printf '%s\n' "$RECIPE_VERSION" > "$STATE/.recipe-version.started.new"
sync "$STATE/.recipe-version.started.new" # else a power cut after the rename could leave an empty record
mv -f "$STATE/.recipe-version.started.new" "$STATE/recipe-version.started"
SECRETS="$CONF/secrets"
INBOX="$STATE/inbox"
INBOX_KEY_DIR="$CONF/inbox-key"
INBOX_KEY="$INBOX_KEY_DIR/key.pem"
CI_HOME=/var/lib/factory-ci
CI_WORK="$CI_HOME/work"
CI_REPO="$CI_HOME/repo"
CI_RESULTS=/var/lib/factory-ci-results
CI_SPOOL=/var/spool/factory-ci

# 0a. Inbox key: first thing of every provision (REQ-048) -----------------------------------------------
# RSA-3072 key, private part root-only, kept across provisions (a new box makes a new one). box-up.sh encrypts the
# status token to its public part, which leaves root only as one line on the console device (console_dev: /dev/hvc0 on
# Lima vz, which the host records in ~/.lima/<name>/serialv.log; /dev/console is tty1 there and reaches nothing).
set +x # the key line and the token move below never run under `set -x`
# systemd starts a getty on hvc0 as soon as the device exists; its login prompt has no newline and a later login would make
# its user the owner of the terminal. It is masked and stopped (a failure only logs: the line is written after a newline).
if [ -c /dev/hvc0 ]; then
  timeout 20 systemctl mask --now serial-getty@hvc0.service >/dev/null 2>&1 || log "console: serial-getty@hvc0 could not be masked"
fi
mkdir -p "$INBOX_KEY_DIR"; chown root:root "$INBOX_KEY_DIR"; chmod 0700 "$INBOX_KEY_DIR"
if [ ! -e "$INBOX_KEY" ]; then
  ( umask 077; openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$INBOX_KEY" )
fi
chown root:root "$INBOX_KEY"; chmod 0600 "$INBOX_KEY"
inbox_pub="$(openssl pkey -in "$INBOX_KEY" -pubout -outform DER | base64 -w 0)"
console_line "FACTORY-BOX-INBOX-KEY $inbox_pub"

# 0b. Token move: right after the key line, at every provision (REQ-048) -----------------------------------
# What the move needs: the group factory-ci, the box user (owner group of the inbox), the secrets folder and the inbox.
getent group factory-ci >/dev/null || groupadd --system factory-ci
id "$BOX_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$BOX_USER"
mkdir -p "$SECRETS" "$INBOX"
chown root:factory-ci "$SECRETS"; chmod 0750 "$SECRETS"
# `acl` may not be installed yet on a first provision (no token can be sent before one); step 3b runs it again.
if command -v setfacl >/dev/null; then setfacl -b "$SECRETS"; fi
chown root:"$BOX_USER" "$INBOX"; chmod 0730 "$INBOX"
# The checks, in this order; token_move_fail names the first that failed. No content is ever printed or logged: the
# ciphertext sits only in a root-only temp folder, the clear text only in a local variable and pipes, then in $SECRETS.
# Character classes are spelled out, so the locale does not change what they match.
re_entry='^status-token\.[0123456789abcdef]{32}$'
re_stat='^regular file ([^ ]+) 1 ([0123456789]+)$'
re_token='^github_pat_[ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_]{22,255}$'
token_move_fail=""
token_move_tmp=""
token_move() {
  local entry entries=() st size tok sum tmpf
  token_move_fail=hash-unset
  [ -n "${STATUS_TOKEN_SHA256:-}" ] || return 1
  token_move_fail=count
  for entry in "$INBOX"/status-token.*; do
    if [[ "${entry##*/}" =~ $re_entry ]]; then entries+=("$entry"); fi
  done
  [ "${#entries[@]}" -eq 1 ] || return 1
  entry="${entries[0]}"
  token_move_fail=stat
  st="$(LC_ALL=C stat -c '%F %U %h %s' -- "$entry" 2>/dev/null)" || return 1
  [[ "$st" =~ $re_stat ]] || return 1
  [ "${BASH_REMATCH[1]}" = "$BOX_USER" ] || return 1
  size="${BASH_REMATCH[2]}"
  [ "$size" -ge 1 ] && [ "$size" -le 1024 ] || return 1
  token_move_fail="read"
  token_move_tmp="$(mktemp -d /root/factory-box-inbox.XXXXXXXX)" || return 1
  ( umask 077; timeout 5 dd if="$entry" of="$token_move_tmp/ciphertext" iflag=nofollow,nonblock bs=1024 count=1 2>/dev/null ) || return 1
  [ "$(stat -c '%s' -- "$token_move_tmp/ciphertext")" = "$size" ] || return 1
  token_move_fail=decrypt
  # `&& printf x` keeps trailing newlines of the clear text, so the format check below sees the text whole.
  tok="$(base64 -d "$token_move_tmp/ciphertext" 2>/dev/null \
    | openssl pkeyutl -decrypt -inkey "$INBOX_KEY" -pkeyopt rsa_padding_mode:oaep 2>/dev/null && printf x)" || return 1
  tok="${tok%x}"
  token_move_fail=format
  [[ "$tok" =~ $re_token ]] || { tok=""; return 1; }
  token_move_fail="hash"
  sum="$(printf '%s' "$tok" | sha256sum)"; sum="${sum%% *}"
  [ "$sum" = "$STATUS_TOKEN_SHA256" ] || { tok=""; return 1; }
  # All checks passed: the text and one newline, through a root 0600 temp file inside the secrets folder.
  token_move_fail="write"
  tmpf="$(mktemp "$SECRETS/.status-token.XXXXXXXX")" || { tok=""; return 1; }
  if ! printf '%s\n' "$tok" > "$tmpf" || ! install -m 0440 -o root -g factory-ci "$tmpf" "$SECRETS/status-token"; then
    tok=""; rm -f "$tmpf"; return 1
  fi
  tok=""
  rm -f "$tmpf" || return 1
  # An ACL entry would pass the 0440 mode check (lstat shows the mask in the group bits): fail closed without it.
  if ! setfacl -b "$SECRETS/status-token"; then rm -f "$SECRETS/status-token"; token_move_fail=write-acl; return 1; fi
  token_move_fail=""
}
if token_move; then evidence "status token: installed"; else evidence "status token: not installed (first failed check: $token_move_fail)"; fi
# In every case: every inbox entry and the temp folder are removed; after a failed check the current token stays.
# The inbox is moved aside and made again, so a `dev` process that keeps writing in it cannot stop the recipe (a `find -delete`
# fails when an entry appears during the walk); the old folder is removed at best, and again at the next provision.
rm -rf "$STATE"/inbox-old.* || log "inbox: an old inbox folder could not be removed (a dev process keeps writing in it)"
old_inbox="$STATE/inbox-old.$$"
mv -T "$INBOX" "$old_inbox"
mkdir "$INBOX"; chown root:"$BOX_USER" "$INBOX"; chmod 0730 "$INBOX"
rm -rf "$old_inbox" || log "inbox: the old entries could not all be removed (left in $old_inbox until the next provision)"
if [ -n "$token_move_tmp" ]; then rm -rf "$token_move_tmp"; fi
if [ -f "$SECRETS/status-token" ]; then
  token_hash="$(head -n 1 "$SECRETS/status-token" | tr -d '\n' | sha256sum)"
  evidence "status token sha256 prefix: ${token_hash:0:12}"
else
  evidence "status token: none installed"
fi
canary inbox-key "root root 600" "$(stat -c '%U %G %a' "$INBOX_KEY")"
canary inbox-empty 0 "$(find "$INBOX" -mindepth 1 | wc -l)"
# The console device (REQ-048 B-3): a character device owned by root, no write for others, and for the group only when it
# is `tty` with no member; `dev` is removed from `tty` in step 3. A device that does not exist (a VPS by hand) is skipped.
if [ -c /dev/hvc0 ]; then
  hvc_stat="$(stat -c '%U %G %a' /dev/hvc0)"; hvc_owner="${hvc_stat%% *}"; hvc_rest="${hvc_stat#* }"; hvc_group="${hvc_rest%% *}"
  hvc_mode="${hvc_rest##* }"; hvc_mode="$(printf '%04d' "$hvc_mode")"; hvc_group_ok=ok
  if (( (8#${hvc_mode:2:1}) & 2 )); then
    { [ "$hvc_group" = tty ] && [ -z "$(getent group tty | cut -d: -f4)" ]; } || hvc_group_ok=bad
  fi
  canary console-dev-owner root "$hvc_owner"
  canary console-dev-others 0 "${hvc_mode:3:1}"
  canary console-dev-group ok "$hvc_group_ok"
fi
# The recipe version of the last complete provision (moved aside above; step 7 writes the new one).
prev_recipe_version="$(cat "$STATE/recipe-version.previous" 2>/dev/null || true)"

# 1. Packages ---------------------------------------------------------------------------
want_pkgs="acl ca-certificates curl git gh jq xz-utils unzip build-essential python3 ripgrep nftables meson ninja-build libcap-dev pkgconf socat uidmap podman slirp4netns passt openssh-server apparmor apparmor-utils dbus-user-session"
# shellcheck disable=SC2086
if ! dpkg -s $want_pkgs >/dev/null 2>&1; then
  log "apt: installing packages"
  apt-get update -qq
  # shellcheck disable=SC2086
  apt-get install -y -qq --no-install-recommends $want_pkgs
fi
# Upstream bubblewrap as /usr/bin/bwrap (REQ-051): Ubuntu 24.04 ships 0.9.0 and the kernel refuses agents below 0.12.0. The apt package
# is not in want_pkgs and is removed first, so that an update of it cannot overwrite the file below (its file is /usr/bin/bwrap too).
if dpkg -s bubblewrap >/dev/null 2>&1; then
  log "apt: removing the distribution's bubblewrap"
  apt-get remove -y -qq bubblewrap
fi
if [ "$(/usr/bin/bwrap --version 2>/dev/null || true)" != "bubblewrap $BWRAP_VERSION" ]; then
  log "bubblewrap $BWRAP_VERSION"
  tmp=$(mktemp -d); f="bubblewrap-$BWRAP_VERSION.tar.xz"
  fetch_checked "https://github.com/containers/bubblewrap/releases/download/v$BWRAP_VERSION/$f" "$BWRAP_SHA256" "$tmp/$f"
  tar -xJf "$tmp/$f" -C "$tmp"
  meson setup "$tmp/build" "$tmp/bubblewrap-$BWRAP_VERSION" --prefix=/usr -Dman=disabled -Dtests=false -Dselinux=disabled \
    -Dbash_completion=disabled -Dzsh_completion=disabled >/dev/null
  ninja -C "$tmp/build" >/dev/null
  install -o root -g root -m 0755 "$tmp/build/bwrap" /usr/bin/bwrap
  rm -rf "$tmp"
fi
# The box marker (REQ-051 S-1): the kernel reads it to know that it runs in a box. A regular file owned by root, not writable by
# anyone else, under root's folder; `dev` cannot create or change it. Written to a new name and moved, so no reader sees half a file.
printf 'factory-box\n' > "$CONF/.box.new"; chown root:root "$CONF/.box.new"; chmod 0644 "$CONF/.box.new"; mv -f "$CONF/.box.new" "$CONF/box"
# Managed settings of the pinned Claude Code: its `sandbox.bwrapPath` is honored only from here (checked in the 2.1.358 binaries: "Only honored
# from admin-controlled managed settings"), so an agent's PATH cannot choose which bwrap the agent's own sandbox runs.
install -d -o root -g root -m 0755 /etc/claude-code
printf '{\n  "sandbox": { "bwrapPath": "/usr/bin/bwrap" }\n}\n' > /etc/claude-code/.managed-settings.new
chown root:root /etc/claude-code/.managed-settings.new; chmod 0644 /etc/claude-code/.managed-settings.new
mv -f /etc/claude-code/.managed-settings.new /etc/claude-code/managed-settings.json

# 2. Node, pnpm, gitleaks, Opengrep, Claude Code: pinned, checksummed, no installer script -------------------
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
  tmp=$(mktemp -d); f="pnpm-$PNPM_VERSION.tgz"
  fetch_checked "https://registry.npmjs.org/pnpm/-/$f" "$PNPM_SHA256" "$tmp/$f"
  /usr/local/bin/npm install -g --silent "$tmp/$f"
  rm -rf "$tmp"
  ln -sf "/opt/node-v$NODE_VERSION/bin/pnpm" /usr/local/bin/pnpm
fi
if ! grep -q "$GITLEAKS_VERSION" <<<"$(gitleaks version 2>/dev/null)"; then
  log "gitleaks $GITLEAKS_VERSION"
  tmp=$(mktemp -d); f="gitleaks_${GITLEAKS_VERSION}_linux_${GL_ARCH}.tar.gz"
  fetch_checked "https://github.com/gitleaks/gitleaks/releases/download/v$GITLEAKS_VERSION/$f" "$(sha_of GITLEAKS_SHA256)" "$tmp/$f"
  tar -xzf "$tmp/$f" -C "$tmp" gitleaks; install -m 0755 "$tmp/gitleaks" /usr/local/bin/gitleaks; rm -rf "$tmp"
fi
# Opengrep for `fx check sast` (REQ-062): one binary under /usr/local/bin, outside the home folders that the check sandbox hides.
# A file whose digest is the pin is kept; any other one is replaced.
if [ "$ARCH" != ARM64 ]; then
  log "opengrep: no pinned binary for this arch, \`fx check sast\` refuses here"
elif ! echo "$OPENGREP_SHA256_ARM64  /usr/local/bin/opengrep" | sha256sum --check --strict - >/dev/null 2>&1; then
  log "opengrep $OPENGREP_VERSION"
  tmp=$(mktemp -d)
  fetch_checked "https://github.com/opengrep/opengrep/releases/download/v$OPENGREP_VERSION/opengrep_linux_aarch64" "$OPENGREP_SHA256_ARM64" "$tmp/opengrep"
  install -o root -g root -m 0755 "$tmp/opengrep" /usr/local/bin/opengrep; rm -rf "$tmp"
fi
if ! grep -q "^$CLAUDE_CODE_VERSION " <<<"$(claude --version 2>/dev/null)"; then
  log "claude code $CLAUDE_CODE_VERSION"
  tmp=$(mktemp -d)
  fetch_checked "https://downloads.claude.ai/claude-code-releases/$CLAUDE_CODE_VERSION/linux-$CC_ARCH/claude" "$(sha_of CLAUDE_CODE_SHA256)" "$tmp/claude"
  install -m 0755 "$tmp/claude" /usr/local/bin/claude; rm -rf "$tmp"
fi
# root-owned binary: the box user cannot update it; the recipe does
printf 'export DISABLE_AUTOUPDATER=1\n' > /etc/profile.d/factory-box.sh

# 3. User `dev`, no sudo ------------------------------------------------------------------------
id "$BOX_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$BOX_USER"
# adm and systemd-journal read the system journal, which receives `fx box ci`'s stderr (REQ-048): the box user is in neither.
for g in sudo admin lxd docker adm systemd-journal tty; do
  if getent group "$g" >/dev/null; then gpasswd -d "$BOX_USER" "$g" >/dev/null 2>&1 || true; fi
done
rm -f /etc/sudoers.d/90-cloud-init-users /etc/sudoers.d/90-lima-users "/etc/sudoers.d/$BOX_USER"
grep -q "^$BOX_USER:" /etc/subuid || usermod --add-subuids 100000-165535 --add-subgids 100000-165535 "$BOX_USER"
loginctl enable-linger "$BOX_USER" >/dev/null 2>&1 || true

# 3b. CI user `ci`, group `factory-ci`, folders (REQ-048) ----------------------------------------------------
# `ci` runs only `fx box ci`; groups `ci` and `factory-ci` only; the box user is never in `factory-ci`.
getent group ci >/dev/null || groupadd --system ci
if ! id ci >/dev/null 2>&1; then
  useradd --system --gid ci --groups factory-ci --home-dir "$CI_HOME" --no-create-home --shell /usr/sbin/nologin ci
fi
usermod --gid ci --groups factory-ci --home "$CI_HOME" --shell /usr/sbin/nologin ci
for g in sudo admin lxd docker; do
  if getent group "$g" >/dev/null; then gpasswd -d ci "$g" >/dev/null 2>&1 || true; fi
done
gpasswd -d "$BOX_USER" factory-ci >/dev/null 2>&1 || true
gpasswd -M ci factory-ci
mkdir -p "$CI_HOME"; chown ci:ci "$CI_HOME"; chmod 0700 "$CI_HOME"
chown root:factory-ci "$SECRETS"; chmod 0750 "$SECRETS"; setfacl -b "$SECRETS"
# S-5's record per sha, read by the merge procedure as the box user: setgid, so each record takes the group of the box user.
mkdir -p "$CI_RESULTS"; chown ci:"$BOX_USER" "$CI_RESULTS"; chmod 2750 "$CI_RESULTS"

# 4. SSH: key only, box user only -----------------------------------------------------------------
cat > "$SSHD_CONF" <<'BOXEOF'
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

# 6b. Kernel settings: hard links, ptrace, no core dump (REQ-048) ----------------------------------------------
# LimitCORE=0 does not hold when core_pattern pipes the core to a helper (core(5)): plain `core`, no suid dumps, no apport.
cat > /etc/sysctl.d/60-factory-box.conf <<'BOXEOF'
fs.protected_hardlinks = 1
kernel.yama.ptrace_scope = 1
BOXEOF
cat > /etc/sysctl.d/60-factory-box-core.conf <<'BOXEOF'
kernel.core_pattern = core
fs.suid_dumpable = 0
BOXEOF
if systemctl cat apport.service >/dev/null 2>&1; then systemctl disable --now apport.service >/dev/null 2>&1; fi
sysctl --system >/dev/null

# 6c. Spool and runner clone (REQ-048) ------------------------------------------------------------------
# git with the runner's read access to the repository (REQ-062), for the clone below and the fetch of the runner script. The
# status token goes to git through its environment, for this one address: never in an argument, a URL or a file; redirects
# off, as for the fetch of `fx box ci`. With no readable token git runs without one, which works while the repository is public.
mkdir -p /usr/local/libexec
cat > /usr/local/libexec/.factory-ci-git.new <<'BOXEOF'
#!/bin/bash
set -euo pipefail
url=https://github.com/tipyaf/factory.git
token_file=/etc/factory-box/secrets/status-token
export GIT_TERMINAL_PROMPT=0 GIT_CONFIG_COUNT=3
export GIT_CONFIG_KEY_0=http.followRedirects GIT_CONFIG_VALUE_0=false
export GIT_CONFIG_KEY_1="http.$url.followRedirects" GIT_CONFIG_VALUE_1=false
export GIT_CONFIG_KEY_2=credential.helper GIT_CONFIG_VALUE_2=
if [ -f "$token_file" ] && [ -r "$token_file" ]; then
  IFS= read -r token < "$token_file"
  export GIT_CONFIG_COUNT=4 GIT_CONFIG_KEY_3="http.$url.extraHeader"
  GIT_CONFIG_VALUE_3="Authorization: Basic $(printf 'x-access-token:%s' "$token" | base64 -w 0)"
  export GIT_CONFIG_VALUE_3
  unset token
fi
exec /usr/bin/git -c core.hooksPath=/dev/null -c core.fsmonitor=false "$@"
BOXEOF
chown root:root /usr/local/libexec/.factory-ci-git.new; chmod 0755 /usr/local/libexec/.factory-ci-git.new
mv -f /usr/local/libexec/.factory-ci-git.new /usr/local/libexec/factory-ci-git
# The box user drops a sha in the spool (write and search, no listing); `ci` reads it.
mkdir -p "$CI_SPOOL"; chown ci:"$BOX_USER" "$CI_SPOOL"; chmod 0730 "$CI_SPOOL"
# Runner clone, as `ci`: no tags ever (a tag named like a branch would steer it), and none on later fetches either.
if [ ! -e "$CI_REPO" ]; then
  log "runner clone"
  runuser -u ci -- /usr/local/libexec/factory-ci-git -C "$CI_HOME" clone --no-tags https://github.com/tipyaf/factory.git "$CI_REPO" \
    || { evidence "runner clone failed: a private repository needs the status token with \"Contents: Read-only\""; exit 1; }
fi
runuser -u ci -- git -C "$CI_REPO" config remote.origin.tagOpt --no-tags
# Once, from a provision of an older recipe: the first install of version 3 fetches through the registry window.
case "$prev_recipe_version" in ''|*[!0-9]*) prev_version_number=0 ;; *) prev_version_number="$prev_recipe_version" ;; esac
if [ "$prev_version_number" -lt 3 ]; then
  log "runner clone: removing node_modules and repo.store (previous recipe version '${prev_recipe_version}')"
  runuser -u ci -- rm -rf "$CI_REPO/node_modules" "$CI_HOME/repo.store"
fi
# A lock left by a run that died with the box (no `ci` process alive).
# The same moment: whatever a check left in the work folder (a tree nested past PATH_MAX, a folder at mode 000) is removed, so a
# re-provision always repairs a box whose runs stopped on a leftover. `chmod` and `rm` walk by descriptors and follow no link.
# The path unit is stopped first, so that no run starts while the recipe works on these folders or rewrites the runner script
# (REQ-048 N-1); a spool file dropped meanwhile starts a run when the unit starts again, at the end or when the recipe fails.
path_unit_stopped=0; rc=0
path_unit_restore() { if [ "$path_unit_stopped" = 1 ]; then path_unit_stopped=0; systemctl start factory-ci.path >/dev/null 2>&1 || true; fi; }
trap 'rc=$?; path_unit_restore; recipe_stopped "$rc" || true' EXIT
if systemctl cat factory-ci.path >/dev/null 2>&1; then
  if systemctl stop factory-ci.path; then path_unit_stopped=1; else log "runner: the path unit could not be stopped"; fi
fi
# The clear only runs when no `ci` process lives and the service is not active (a run that began before the stop goes on).
if [ -z "$(pgrep -u ci || true)" ] && ! systemctl is-active --quiet factory-ci.service; then
  runuser -u ci -- rm -f "$CI_REPO/.git/factory-box-ci.lock"
  if [ -d "$CI_WORK" ] && [ ! -L "$CI_WORK" ]; then
    runuser -u ci -- /bin/chmod -R u+rwx -- "$CI_WORK" || log "work folder: chmod did not reach every entry"
    runuser -u ci -- /usr/bin/find "$CI_WORK" -mindepth 1 -maxdepth 1 -exec /bin/rm -rf -- {} + || log "work folder: some entries could not be removed"
  fi
fi

# 6d. Box CI units and runner (REQ-048) -------------------------------------------------------------------
# One spool file per start. The script exports and sets no environment variable, and the unit sets no Environment=:
# `fx box ci` refuses GIT_*, LD_*, NODE_*, OPENSSL_*, proxy and CA variables and SSLKEYLOGFILE.
# Written to a temporary name, then moved over: bash reads a running script by position, so a run in progress keeps its old text.
cat > /usr/local/libexec/.factory-ci-run.new <<'BOXEOF'
#!/bin/bash
# Run by factory-ci.service as `ci`, one spool file per start (REQ-048). Every step runs in the runner clone.
set -euo pipefail
spool=/var/spool/factory-ci
sha_re='^[0123456789abcdef]{40}$'
git_safe=(-c core.hooksPath=/dev/null -c core.fsmonitor=false)
say() { printf 'factory-ci-run: %s\n' "$*"; }
cd /var/lib/factory-ci/repo
# 1. Entries that are not regular files (folder, FIFO, link, ...): renamed with a leading dot, out of the path unit's
# glob. A rename that fails ends this start before anything runs (fail closed), and every later start, until it is gone.
for p in "$spool"/*; do
  if [ ! -e "$p" ] && [ ! -L "$p" ]; then continue; fi
  if [ -L "$p" ] || [ ! -f "$p" ]; then
    name="${p##*/}"
    # The new name never holds the old one (a name of 231 to 255 bytes would pass 255 bytes); the old name goes to the journal.
    if ! mv -T -- "$p" "$spool/.bad.$(date +%s%N).$$" 2>/dev/null; then
      say "$(printf 'cannot rename spool entry %q (not a regular file): box CI stops until it is removed' "$name")"
      exit 1
    fi
    say "$(printf 'spool entry %q is not a regular file: renamed .bad.<time>.<pid>' "$name")"
  fi
done
# 2. Regular files whose name is not a 40-hex sha: deleted, each with a journal line.
for p in "$spool"/*; do
  if [ -L "$p" ] || [ ! -f "$p" ]; then continue; fi
  name="${p##*/}"
  if ! [[ "$name" =~ $sha_re ]]; then
    rm -f -- "$p"
    say "$(printf 'spool file %q removed: not a 40-hex sha' "$name")"
  fi
done
# 3. The first valid file in name order: deleted, then run.
sha=""
for p in "$spool"/*; do
  name="${p##*/}"
  if [[ "$name" =~ $sha_re ]] && [ -f "$p" ] && [ ! -L "$p" ]; then sha="$name"; rm -f -- "$p"; break; fi
done
if [ -z "$sha" ]; then exit 0; fi
# The only call that reaches GitHub; no automatic maintenance, which would start processes that keep the token.
/usr/local/libexec/factory-ci-git fetch --no-tags --prune --no-auto-maintenance origin
tags="$(/usr/bin/git "${git_safe[@]}" for-each-ref --format='%(refname)' refs/tags)"
if [ -n "$tags" ]; then
  say "tags found in the runner clone: removed, nothing run for $sha"
  while IFS= read -r ref; do /usr/bin/git "${git_safe[@]}" update-ref -d "$ref"; done <<< "$tags"
  exit 1
fi
# Always the full ref: git resolves `origin/main` to a tag of that name first (gitrevisions(7)).
/usr/bin/git "${git_safe[@]}" checkout --detach 'refs/remotes/origin/main^{commit}'
# main's dependencies, in S-4's install window only (registry through the proxy), into the runner clone's own store.
if ! /usr/local/bin/node packages/kernel/src/cli/box-install-main.ts /var/lib/factory-ci/repo /var/lib/factory-ci/repo.store; then
  say "install of main failed: nothing run, nothing posted for $sha"
  exit 1
fi
exec /usr/local/bin/node packages/kernel/src/cli/main.ts box ci "$sha"
BOXEOF
chown root:root /usr/local/libexec/.factory-ci-run.new; chmod 0755 /usr/local/libexec/.factory-ci-run.new
mv -f /usr/local/libexec/.factory-ci-run.new /usr/local/libexec/factory-ci-run
cat > /etc/systemd/system/factory-ci.path <<'BOXEOF'
[Unit]
Description=Factory box CI: spool watch

[Path]
PathExistsGlob=/var/spool/factory-ci/*

[Install]
WantedBy=multi-user.target
BOXEOF
# RestrictAddressFamilies= is a seccomp filter that bwrap and all it starts inherit: it refuses AF_VSOCK, which a
# network namespace may not cover in a Lima vz VM; AF_NETLINK keeps bwrap's loopback setup working.
# TimeoutStartSec=108min: main's install 10 + the commit's install 10 + main's check timeouts 73 (box/checks.yaml) + 15;
# change it with those timeouts, in the same pull request (runner-check.sh asserts it).
# No [Install]: only factory-ci.path is enabled (its glob catches a file already there at boot), so boot never waits for a run.
cat > /etc/systemd/system/factory-ci.service <<'BOXEOF'
[Unit]
Description=Factory box CI: one spool file
After=network-online.target factory-box-firewall.service
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=oneshot
User=ci
ExecStart=/usr/local/libexec/factory-ci-run
NoNewPrivileges=yes
ProtectHome=yes
PrivateTmp=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
UMask=0077
LimitCORE=0
TimeoutStartSec=108min
BOXEOF
systemctl daemon-reload
# A previous recipe version enabled the service too: its link is removed.
rm -f /etc/systemd/system/multi-user.target.wants/factory-ci.service
systemctl daemon-reload
systemctl enable factory-ci.path >/dev/null 2>&1
systemctl start factory-ci.path
path_unit_stopped=0

# 6e. The recipe's own root canaries (REQ-048), logged ------------------------------------------------------
if [ -f "$SECRETS/status-token" ]; then
  # The tmpfs of the check sandbox hides the real token file; without it the file is there.
  hidden=0
  runuser -u ci -- /usr/bin/bwrap --die-with-parent --new-session --unshare-all --cap-drop ALL --ro-bind / / --dev /dev \
    --proc /proc --tmpfs /etc/factory-box/secrets -- /usr/bin/test -e /etc/factory-box/secrets/status-token || hidden=$?
  shown=0
  runuser -u ci -- /usr/bin/bwrap --die-with-parent --new-session --unshare-all --cap-drop ALL --ro-bind / / --dev /dev \
    --proc /proc -- /usr/bin/test -e /etc/factory-box/secrets/status-token || shown=$?
  evidence "canary bwrap-tmpfs: with tmpfs exit $hidden (must not be 0), without exit $shown (must be 0)"
  if [ "$hidden" != 0 ] && [ "$shown" = 0 ]; then canary bwrap-tmpfs ok ok; else canary bwrap-tmpfs ok fail; fi
  canary token-file "root factory-ci 440 1" "$(stat -c '%U %G %a %h' "$SECRETS/status-token")"
  if token_acl="$(getfacl -cp "$SECRETS/status-token" 2>/dev/null)"; then
    canary token-acl 0 "$(printf '%s\n' "$token_acl" | grep -cE '^(user|group):[^:]+:' || true)"
  else
    canary token-acl 0 "getfacl failed"
  fi
fi
if tagopt="$(runuser -u ci -- git -C "$CI_REPO" config remote.origin.tagOpt)"; then
  canary runner-tagopt "--no-tags" "$tagopt"
else
  canary runner-tagopt "--no-tags" "git config failed"
fi
if tags="$(runuser -u ci -- git -C "$CI_REPO" for-each-ref refs/tags)"; then
  canary runner-tags 0 "$(printf '%s' "$tags" | grep -c . || true)"
else
  canary runner-tags 0 "git for-each-ref failed"
fi
# Person-run once at the recipe step of 2.16's build, logged; never run by the recipe itself (see the runbook):
# - The tag canary, with the path unit stopped meanwhile, <tip> being main's tip:
#     systemctl stop factory-ci.path
#     runuser -u ci -- git -C /var/lib/factory-ci/repo tag origin/main <tip>~1
#     runuser -u ci -- touch /var/spool/factory-ci/<tip>
#     runuser -u ci -- /usr/local/libexec/factory-ci-run
#     systemctl start factory-ci.path
#   Expect: the tag line and no install or `box ci` line; `git -C /var/lib/factory-ci/repo for-each-ref refs/tags | wc -l`
#   prints 0; the spool holds no file named <tip>.
# - HYPOTHESIS, the AF_VSOCK canary (logged with the merge condition's run); expect "Address family not supported by protocol":
#     systemd-run --wait --pipe -p User=ci -p RestrictAddressFamilies="AF_UNIX AF_INET AF_INET6 AF_NETLINK" /usr/bin/bwrap \
#       --die-with-parent --new-session --unshare-all --cap-drop ALL --ro-bind / / --dev /dev --proc /proc -- \
#       /usr/bin/socat - VSOCK-CONNECT:2:1024

# 7. Record ------------------------------------------------------------------------------------------
echo "$RECIPE_VERSION" > "$STATE/recipe-version"
evidence "recipe version $RECIPE_VERSION applied"
