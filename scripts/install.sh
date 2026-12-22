#!/usr/bin/env bash
# factory-box installer: scripts/install.sh <X.Y.Z>
#
# Downloads the signed manifest, the signature and the tarball of one release, checks the signature, the manifest and
# the hash, unpacks the release under ~/.local/share/factory-box/releases/<X.Y.Z>, records the version, then runs the
# box-up.sh of that release. Nothing runs before the checks pass. All code is in functions and the last line calls
# main, so a truncated copy does nothing.
set -euo pipefail

BASE_URL="https://github.com/tipyaf/factory/releases/download"
CURL_PROTO="=https"
SSH_KEYGEN="/usr/bin/ssh-keygen"
ALLOWED_SIGNERS='factory-release namespaces="factory-manifest" ssh-ed25519 REPLACE_WITH_RELEASE_KEY'

WORK_DIR=""
STAGE_DIR=""

fail() {
  printf 'factory-box install: %s\n' "$2" >&2
  exit "$1"
}

cleanup() {
  if [ -n "$STAGE_DIR" ]; then rm -rf "$STAGE_DIR"; fi
  if [ -n "$WORK_DIR" ]; then rm -rf "$WORK_DIR"; fi
}

is_version() {
  [[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

# Succeeds when the number $1 is lower than the number $2: digits only, compared without leading zeros.
number_less() {
  local a="${1#"${1%%[!0]*}"}"
  local b="${2#"${2%%[!0]*}"}"
  if [ "${#a}" -ne "${#b}" ]; then
    [ "${#a}" -lt "${#b}" ]
  else
    [[ $a < $b ]]
  fi
}

# Succeeds when the version $1 is lower than the version $2, compared number by number.
version_less() {
  local a1 a2 a3 b1 b2 b3
  local ra="${1#*.}" rb="${2#*.}"
  a1="${1%%.*}"; a2="${ra%%.*}"; a3="${ra#*.}"
  b1="${2%%.*}"; b2="${rb%%.*}"; b3="${rb#*.}"
  if number_less "$a1" "$b1"; then return 0; fi
  if number_less "$b1" "$a1"; then return 1; fi
  if number_less "$a2" "$b2"; then return 0; fi
  if number_less "$b2" "$a2"; then return 1; fi
  number_less "$a3" "$b3"
}

# Keeps the absolute entries of PATH: no empty or relative entry, so no program of the caller's folder is run.
clean_path() {
  local rest="$PATH:"
  local entry kept=""
  while [ -n "$rest" ]; do
    entry="${rest%%:*}"
    rest="${rest#*:}"
    case "$entry" in
      /*) kept="${kept:+$kept:}$entry" ;;
    esac
  done
  PATH="$kept"
  export PATH
}

check_usage() {
  if [ "$#" -ne 1 ] || ! is_version "$1"; then
    fail 2 "usage: install.sh <X.Y.Z>"
  fi
}

check_tools() {
  local tool
  for tool in curl shasum tar limactl jq; do
    command -v "$tool" > /dev/null 2>&1 || fail 1 "missing tool: $tool"
  done
  [ -x "$SSH_KEYGEN" ] || fail 1 "missing tool: $SSH_KEYGEN"
}

check_downgrade() {
  local version="$1"
  local record="$HOME/.config/factory-box/installed-version"
  local installed
  if [ -L "$record" ]; then fail 1 "$record is a link"; fi
  if [ ! -e "$record" ]; then return 0; fi
  if [ ! -f "$record" ]; then fail 1 "$record is not a regular file"; fi
  installed="$(cat "$record")"
  is_version "$installed" || fail 1 "$record does not hold one version"
  if version_less "$version" "$installed"; then
    fail 1 "downgrade from $installed to $version refused"
  fi
}

download() {
  local version="$1" name="$2"
  curl -fsSL --proto "$CURL_PROTO" --proto-redir "$CURL_PROTO" --tlsv1.2 \
    -o "$WORK_DIR/$name" "$BASE_URL/v$version/$name" || fail 1 "download of $name failed"
}

verify_signature() {
  printf '%s\n' "$ALLOWED_SIGNERS" > "$WORK_DIR/signers"
  "$SSH_KEYGEN" -Y verify -f "$WORK_DIR/signers" -I factory-release -n factory-manifest \
    -s "$WORK_DIR/manifest.sig" < "$WORK_DIR/manifest" > /dev/null 2>&1 || fail 1 "the manifest signature is not valid"
}

verify_manifest() {
  local version="$1"
  local tarball="factory-box-$version.tar.gz"
  local head="version=$version"$'\n'"tarball=$tarball"$'\n'"sha256="
  local content expected actual
  content="$(cat "$WORK_DIR/manifest"; printf x)"
  content="${content%x}"
  case "$content" in
    *$'\n') content="${content%$'\n'}" ;;
    *) fail 1 "the manifest is not the three lines of release $version" ;;
  esac
  case "$content" in
    "$head"*) ;;
    *) fail 1 "the manifest is not the three lines of release $version" ;;
  esac
  expected="${content#"$head"}"
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || fail 1 "the manifest holds no sha256 of 64 hex digits"
  actual="$(shasum -a 256 "$WORK_DIR/$tarball")"
  actual="${actual%% *}"
  [ "$actual" = "$expected" ] || fail 1 "the sha256 of $tarball does not match the manifest"
}

unpack() {
  local version="$1"
  local releases="$HOME/.local/share/factory-box/releases"
  local inner="factory-box-$version"
  mkdir -p "$releases"
  STAGE_DIR="$(mktemp -d "$releases/.extract.XXXXXX")"
  tar -xzf "$WORK_DIR/$inner.tar.gz" -C "$STAGE_DIR" || fail 1 "the tarball cannot be extracted"
  if [ -L "$STAGE_DIR/$inner/box/host/box-up.sh" ] || [ ! -f "$STAGE_DIR/$inner/box/host/box-up.sh" ]; then
    fail 1 "the tarball holds no $inner/box/host/box-up.sh"
  fi
  rm -rf "${releases:?}/$version"
  mv "$STAGE_DIR/$inner" "$releases/$version"
  rm -rf "$STAGE_DIR"
  STAGE_DIR=""
}

record_version() {
  local version="$1"
  local dir="$HOME/.config/factory-box"
  local temp
  mkdir -p "$dir"
  temp="$(mktemp "$dir/installed-version.XXXXXX")"
  printf '%s\n' "$version" > "$temp"
  mv -f "$temp" "$dir/installed-version"
}

main() {
  cd "$HOME"
  clean_path
  check_usage "$@"
  local version="$1"
  check_tools
  check_downgrade "$version"
  trap cleanup EXIT
  trap 'exit 1' HUP INT TERM
  WORK_DIR="$(mktemp -d)"
  download "$version" manifest
  download "$version" manifest.sig
  download "$version" "factory-box-$version.tar.gz"
  verify_signature
  verify_manifest "$version"
  check_downgrade "$version"
  unpack "$version"
  check_downgrade "$version"
  record_version "$version"
  rm -rf "$WORK_DIR"
  WORK_DIR=""
  exec "$HOME/.local/share/factory-box/releases/$version/box/host/box-up.sh"
}

main "$@"
