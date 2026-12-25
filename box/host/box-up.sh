#!/bin/bash
# Create or update the factory box on this Mac or Linux computer (Lima). Idempotent: run it again to repair or upgrade.
# Needs `limactl` (Mac: brew install lima). The Ubuntu image is downloaded by Lima and checked against the SHA-256 in
# lima/factory.yaml. Nothing of this computer is mounted in the box.
# Never run this script with `set -x` or `bash -x`: with --status-token it holds the token in a shell variable.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
name="${FACTORY_BOX_NAME:-factory}"
command -v limactl >/dev/null || { echo "limactl not found. Mac: brew install lima" >&2; exit 1; }

# Options (same idempotent recipe; the base install is unchanged without them): flags or ~/.config/factory-box/options,
# one word per line. --with-ollama: the box may reach the host Ollama (Lima gateway 192.168.5.2:11434 -> host loopback;
# Ollama keeps listening on 127.0.0.1 only, this script never changes its bind address). --with-openrouter: nothing to
# open (openrouter.ai is a public host). --with-openrouter is BLOCKED until its own ADR exists (see below).
opts_file="${FACTORY_BOX_OPTIONS:-$HOME/.config/factory-box/options}"
# --forward-agent: forward the Mac's SSH agent into the box. OFF by default and never needed by the recipe. RISK: while a
# session is open, any process in the box (an agent, a postinstall script) can sign with the Mac's keys.
# --status-token <host file> | --status-token - (REQ-048, command line only, never from the options file): put the
# GitHub token of `fx box ci` into the box. The token is encrypted here, on the Mac, to the box's inbox key (RSA-OAEP,
# public part read from the VM's serial log (the box's /dev/hvc0), its fingerprint pinned in ~/.config/factory-box/inbox-key.<name>.sha256);
# the box only ever receives the ciphertext, and the recipe (root) decrypts it. --new-inbox-key: only with
# --status-token, and only after a box rebuild (limactl delete, then box-up.sh): replaces the pinned fingerprint.
with_ollama=0; with_openrouter=0; forward_agent=false
status_token=""; have_status_token=0; new_inbox_key=0
rest=()
while [ $# -gt 0 ]; do
  case "$1" in
    --status-token)
      [ $# -ge 2 ] && [ -n "$2" ] || { echo "--status-token needs a host file or - (standard input)" >&2; exit 2; }
      [ "$have_status_token" = 0 ] || { echo "--status-token given twice" >&2; exit 2; }
      status_token="$2"; have_status_token=1; shift 2 ;;
    --new-inbox-key) new_inbox_key=1; shift ;;
    *) rest+=("$1"); shift ;;
  esac
done
for o in $(grep -v '^[[:space:]]*#' "$opts_file" 2>/dev/null || true) ${rest[@]+"${rest[@]}"}; do
  case "${o#--with-}" in --forward-agent|forward-agent) forward_agent=true ;; ollama) with_ollama=1 ;; openrouter) with_openrouter=1 ;; *) echo "unknown option: $o" >&2; exit 2 ;; esac
done
if [ "$new_inbox_key" = 1 ] && [ "$have_status_token" = 0 ]; then
  echo "--new-inbox-key is only valid with --status-token (after a box rebuild). Nothing was changed." >&2; exit 2
fi

if [ "$with_openrouter" = 1 ]; then
  # Code path kept below, blocked on purpose.
  cat >&2 <<'MSG'
OpenRouter is blocked: ADR-0065 says OpenRouter and Ollama return with their own ADR (terms, confidentiality levels), and a stored key is a new secret under SEC-091. The box has one user and interactive agent sessions run without the per-run sandbox, so a key in the box would be readable by agents. Needs: that ADR, a runner user and a root-owned /etc/factory-box/secrets/. See docs/decisions/ADR-0071 (amendment 11) and box/MEASUREMENTS.md A6. Nothing was stored.
MSG
  exit 3
fi

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp "$here/lima/factory.yaml" "$work/factory.yaml"
"$here/tests/template-check.sh" "$work/factory.yaml" || exit 4  # the committed template must keep forwardAgent false
reach_file="${FACTORY_BOX_REACH:-$HOME/.config/factory-box/reach.list}"
reach="$(grep -v '^[[:space:]]*#' "$reach_file" 2>/dev/null || true)"
if [ "$with_ollama" = 1 ]; then
  bind="$(lsof -nP -iTCP:11434 -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $9; exit}')"
  case "$bind" in
    "") echo "note: nothing listens on host port 11434 yet (Ollama not running). The box rule is added anyway." >&2 ;;
    127.0.0.1:*|localhost:*|"[::1]:"*) ;;
    *) echo "WARNING: host Ollama listens on $bind, not on loopback: it is reachable from your network. Not changed. Set it back to 127.0.0.1." >&2 ;;
  esac
  grep -qx '192.168.5.2:11434' <<<"$reach" || reach="${reach:+$reach$'\n'}192.168.5.2:11434"
fi

# --status-token, steps 1 to 4 (REQ-048). Every refusal exits 2 before anything is changed: no pin written, no box
# stopped, nothing sent. The clear token lives only in the shell variable `line`: never in a file, an argv or a log.
token_sha256=""; ciphertext=""; pin_write=0; pin_old=""
if [ "$have_status_token" = 1 ]; then
  # The box must exist and run (a first run without the option makes it, or moves an old one to recipe version 3).
  if [ "$(limactl list --format '{{.Status}}' "$name" 2>/dev/null || true)" != Running ]; then
    echo "box '$name' does not exist or is not running: run box/host/box-up.sh without --status-token first, then retry. Nothing was changed." >&2; exit 2
  fi
  # 1. The key: the distinct values of the serial log's lines that start with `FACTORY-BOX-INBOX-KEY ` (the recipe
  # prints its line to /dev/hvc0, the only device Lima vz records, after a newline, at every provision; a trailing
  # carriage return of the console is dropped).
  serial_log="$HOME/.lima/$name/serialv.log"
  keys="$(LC_ALL=C sed -n 's/^FACTORY-BOX-INBOX-KEY //p' "$serial_log" 2>/dev/null | LC_ALL=C tr -d '\r' | LC_ALL=C sort -u)"
  if [ -z "$keys" ]; then
    echo "boot the box once, then retry" >&2; exit 2
  fi
  if [ "$(printf '%s\n' "$keys" | wc -l | tr -d ' ')" -ne 1 ]; then
    echo "two inbox keys in the serial log; restart the box and retry" >&2; exit 2
  fi
  key_file="$work/inbox-key.der"  # a public key, no secret
  b64_re='^[A-Za-z0-9+/]+={0,2}$'
  if ! [[ $keys =~ $b64_re ]] \
     || ! printf '%s' "$keys" | /usr/bin/base64 -d > "$key_file" 2>/dev/null || [ ! -s "$key_file" ]; then
    echo "the inbox key line of the serial log is not valid base64; restart the box and retry. Nothing was changed." >&2; exit 2
  fi
  fingerprint="$(shasum -a 256 < "$key_file" | cut -d' ' -f1)"
  hex64_re='^[0-9a-f]{64}$'
  [[ $fingerprint =~ $hex64_re ]] || { echo "cannot compute the inbox key fingerprint. Nothing was changed." >&2; exit 2; }
  # The pin: trust on first use, then refuse any other key unless --new-inbox-key (after a box rebuild only).
  pin_dir="$HOME/.config/factory-box"
  pin_file="$pin_dir/inbox-key.$name.sha256"
  differs="inbox key differs from the pinned one; after a box rebuild, rerun with --new-inbox-key"
  if [ -L "$pin_file" ]; then
    # A link is refused even with --new-inbox-key: remove it by hand.
    echo "$differs (the pin file $pin_file is a link: remove it by hand)" >&2; exit 2
  elif [ -e "$pin_file" ]; then
    # Exactly one line of 64 lowercase hex characters: 65 bytes, the whole line matching.
    if [ -f "$pin_file" ] && [ "$(wc -c < "$pin_file" | tr -d ' ')" = 65 ] && LC_ALL=C grep -Eqx '[0-9a-f]{64}' "$pin_file"; then
      pin_old="$(cat "$pin_file")"
    else
      pin_old="(not a valid fingerprint)"
      [ -f "$pin_file" ] || { echo "$differs (the pin file $pin_file is not a regular file)" >&2; exit 2; }
    fi
    if [ "$pin_old" != "$fingerprint" ] && [ "$new_inbox_key" = 0 ]; then
      echo "$differs" >&2; exit 2
    fi
    [ "$new_inbox_key" = 0 ] || pin_write=1
  else
    pin_old="(none)"; pin_write=1
  fi
  # 2. The token: one line, from standard input with echo off (-), or the first line of the host file.
  line=""
  if [ "$status_token" = - ]; then
    [ -t 0 ] && printf 'GitHub token for factory-box/gate (hidden): ' >&2
    IFS= read -rs line || [ -n "$line" ] || { [ -t 0 ] && echo >&2; echo "no token read on standard input. Nothing was changed." >&2; exit 2; }
    [ -t 0 ] && echo >&2
  else
    { IFS= read -r line < "$status_token"; } 2>/dev/null || [ -n "$line" ] || { echo "cannot read a line from $status_token. Nothing was changed." >&2; exit 2; }
  fi
  token_re='^github_pat_[A-Za-z0-9_]{22,255}$'
  if ! [[ $line =~ $token_re ]]; then
    unset line
    echo "the line read is not a fine-grained GitHub token (github_pat_...). Nothing was changed." >&2; exit 2
  fi
  # 3. The ciphertext. printf is a shell builtin: the token is in no argv.
  if ! ciphertext="$(printf '%s' "$line" | /usr/bin/openssl pkeyutl -encrypt -pubin -keyform DER -inkey "$key_file" -pkeyopt rsa_padding_mode:oaep | /usr/bin/base64)" \
     || ! [[ $ciphertext =~ $b64_re ]]; then
    unset line
    echo "encrypting the token to the inbox key failed. Nothing was changed." >&2; exit 2
  fi
  # 4. The hash, written into the generated recipe.sh below (no secret: see REQ-048).
  if ! token_sha256="$(printf '%s' "$line" | shasum -a 256 | cut -d' ' -f1)" \
     || ! [[ $token_sha256 =~ $hex64_re ]]; then
    unset line
    echo "hashing the token failed. Nothing was changed." >&2; exit 2
  fi
  unset line
  # Every check passed: now write the pin (trust on first use, or --new-inbox-key).
  if [ "$pin_write" = 1 ]; then
    (
      umask 077
      mkdir -p "$pin_dir"
      tmp_pin="$(mktemp "$pin_dir/.inbox-key.$name.XXXXXX")"
      printf '%s\n' "$fingerprint" > "$tmp_pin"
      chmod 600 "$tmp_pin"
      mv -f "$tmp_pin" "$pin_file"
    )
    if [ "$new_inbox_key" = 1 ]; then
      echo "inbox key pin replaced: old $pin_old, new $fingerprint"
    else
      echo "inbox key pinned (first use): $fingerprint"
    fi
  fi
fi

{
  echo '#!/bin/bash'
  grep -v '^#' "$here/versions.env"
  # Private host:port pairs the box may reach (everything else private is refused). Empty by default.
  printf 'REACH_LIST=%q\n' "$reach"
  # Only with --status-token: the sha256 of the token line the recipe may install from the inbox (REQ-048).
  if [ -n "$token_sha256" ]; then printf 'STATUS_TOKEN_SHA256=%s\n' "$token_sha256"; fi
  sed '1d' "$here/install.sh"
} > "$work/recipe.sh"

started=1
boxes="$(limactl list -q 2>/dev/null)" || true  # read whole first: a pipe into grep -q could miss a box under pipefail
if grep -qx "$name" <<<"$boxes"; then
  if [ -n "$ciphertext" ]; then
    # 5. The send, right before the stop and restart that run the provision. Standard input carries the ciphertext only;
    # the 32-hex name is drawn inside the box's shell (in no argv); `set -C` refuses to overwrite an existing name.
    if ! printf '%s\n' "$ciphertext" | limactl shell "$name" -- /bin/sh -c 'set -C; umask 077; n=$(od -An -N16 -tx1 /dev/urandom | tr -d " \n"); exec cat > /var/lib/factory-box/inbox/status-token.$n'; then
      echo "sending the encrypted token to box '$name' failed; the box was not restarted. Retry box/host/box-up.sh --status-token." >&2; exit 1
    fi
  fi
  # The recipe is stored in the instance (system provision): replace it, then restart so it runs again.
  echo "box '$name' exists: replacing its recipe and restarting"
  limactl stop "$name" >/dev/null 2>&1 || true
  script_json="$(jq -Rs . < "$work/recipe.sh")"
  # Also set forwardAgent (false unless --forward-agent) on existing VMs: other template changes (cpus, memory) are not re-applied (edit them with limactl).
  limactl edit --tty=false "$name" --set ".ssh.forwardAgent = $forward_agent | .provision = [{\"mode\": \"system\", \"script\": $script_json}]"
  limactl start "$name" || started=0
else
  [ -z "$ciphertext" ] || { echo "box '$name' not found; nothing was sent. Run box/host/box-up.sh without --status-token first." >&2; exit 2; }
  # The template is the Mac's: its vmType vz exists there only. On Linux the machine is QEMU, without Lima's host resolver: that one
  # rewrites the box's DNS (192.168.5.3:53) to a random port of the gateway 192.168.5.2, which the box's firewall refuses. Without it
  # QEMU's own network answers on 192.168.5.3:53 and asks the resolver of the host; the firewall rules are the same on both.
  machine=""
  if [ "$(uname -s)" = Linux ]; then machine=' | .vmType = "qemu" | .hostResolver.enabled = false'; fi
  limactl create --tty=false --name "$name" "$work/factory.yaml" --set ".ssh.forwardAgent = $forward_agent$machine"
  limactl start "$name" || started=0
fi
# `limactl start` exits 0 even when the recipe failed. The recipe takes its record away first and writes it back at its end only.
want="$(sed -n 's/^RECIPE_VERSION=//p' "$here/versions.env")"
got=""
if [ "$started" = 1 ]; then
  got="$(limactl shell "$name" cat /var/lib/factory-box/recipe-version </dev/null 2>/dev/null | LC_ALL=C tr -cd '0-9')" || true
fi
if [ "$got" != "$want" ]; then
  if [ "$started" = 1 ]; then
    echo "box '$name' started, but its recipe did not finish: recipe version ${got:-none}, expected $want." >&2
  else
    # Also when limactl only stopped waiting (10 minutes): a slow computer or connection needs longer for the first run.
    echo "'limactl start $name' failed, or stopped waiting after 10 minutes: the recipe may still be running in the box." >&2
    echo "Wait a few minutes, then run box/host/box-status.sh: recipe version $want means that it finished. If the box is not running, see $HOME/.lima/$name/ha.stderr.log." >&2
  fi
  # What this computer recorded of this boot, as plain text. With QEMU serial.log holds the output of the recipe; on a Mac only the
  # recipe's own fixed lines leave the box, in serialv.log.
  dir="$HOME/.lima/$name"; seen=0
  # Only the lines of cloud-init, which runs the recipe: the boot writes many others after them.
  output="$(LC_ALL=C tr -cd '[:print:]\n' < "$dir/serial.log" 2>/dev/null | grep -F 'cloud-init[' | tail -n 20)" || true
  if [ -n "$output" ]; then
    seen=1; printf 'Last lines of the recipe and its commands in %s:\n%s\n' "$dir/serial.log" "$output" >&2
  fi
  recipe_lines="$(LC_ALL=C tr -cd '[:print:]\n' < "$dir/serialv.log" 2>/dev/null | grep '^\[factory-box\]' | tail -n 5)" || true
  if [ -n "$recipe_lines" ]; then
    seen=1; printf 'Last steps of the recipe in %s:\n%s\n' "$dir/serialv.log" "$recipe_lines" >&2
  fi
  [ "$seen" = 1 ] || echo "This computer recorded no line of the recipe in $dir." >&2
  echo "The whole log is /var/log/cloud-init-output.log in the box; only root can read it there." >&2
  exit 1
fi
echo "box '$name' is up. Check: box/host/box-status.sh"
[ -n "$ciphertext" ] && echo "token sent encrypted. The recipe's log in the box shows the installed token's 12-character hash, or names the check that refused."
[ "$forward_agent" = true ] && echo "WARNING: SSH agent forwarding is ON (--forward-agent): any process in the box can sign with your Mac's keys while a session is open." >&2
if [ "$with_openrouter" = 1 ]; then
  limactl shell "$name" test -s .config/factory-box/secrets/openrouter.key 2>/dev/null \
    || echo "OpenRouter key not set yet: run box/host/box-secret.sh openrouter (you type it once, hidden)."
fi
