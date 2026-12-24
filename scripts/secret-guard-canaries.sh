#!/usr/bin/env bash
# Canary tests of the secret guard (docs/kernel/secret-guard.md): the rules of
# .gitleaks.toml, then the git hooks in a throwaway repository with a bare remote.
# Run from the repository: scripts/secret-guard-canaries.sh (needs gitleaks and the Node of
# .nvmrc on PATH, and `pnpm install` done: the hooks run `fx check secrets` and `fx check emails` too).
# CI runs it in the `secrets` job.
#
# Every fake secret is generated at run time. This file holds no secret-shaped
# literal (it is scanned too): keys are spelled in parts, values are random. The
# refused e-mail address is built the same way and is never printed.
# `condition && ok || ko` is meant (ok does not fail), and the fake values are plain ASCII.
# shellcheck disable=SC2015,SC2018,SC2019,SC2181
set -uo pipefail

root=$(git rev-parse --show-toplevel)
config="$root/.gitleaks.toml"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failures=0

ok() { printf 'ok    %s\n' "$1"; }
ko() { printf 'FAIL  %s\n' "$1"; failures=$((failures + 1)); }
rnd() { LC_ALL=C tr -dc "$1" </dev/urandom | head -c "$2"; }
alnum() { rnd 'A-Za-z0-9' "$1"; }

# Key words in two parts, so that this file matches no rule.
pw="pass""word"
PW=$(printf '%s' "$pw" | tr 'a-z' 'A-Z')
begin="-----BEGIN"
fake_key() {
  printf '%s OPENSSH PRIVATE KEY-----\n' "$begin"
  rnd 'A-Za-z0-9+/' 280 | fold -w 70
  printf '\n-----END OPENSSH PRIVATE KEY-----\n'
}
fake_aws() { printf 'aws_access_key_id = AKIA%s\n' "$(rnd 'A-Z2-7' 16)"; }

# scan <file name> <content>: exit 99 = finding, 0 = none, other = error.
scan() {
  local dir
  dir=$(mktemp -d "$work/rule.XXXXXX")
  mkdir -p "$dir/$(dirname "$1")"
  printf '%s\n' "$2" >"$dir/$1"
  gitleaks dir --no-banner --log-level error --exit-code 99 -c "$config" "$dir" >/dev/null 2>&1
}
must_find() {
  scan "$2" "$3"
  case $? in 99) ok "rule finds: $1" ;; 0) ko "rule misses: $1" ;; *) ko "gitleaks error on: $1" ;; esac
}
must_pass() {
  scan "$2" "$3"
  case $? in 0) ok "rule passes: $1" ;; 99) ko "false positive: $1" ;; *) ko "gitleaks error on: $1" ;; esac
}

echo "== rules (.gitleaks.toml)"
must_find "private key block" key.txt "$(fake_key)"
must_find "AWS access key" aws.cfg "$(fake_aws)"
must_find "env line" app.env "DB_$PW=$(alnum 12)"
must_find "env value with \$" .env "DB_$PW=$(alnum 4)\$$(alnum 6)"
must_find "env value with #" .env "DB_$PW=$(alnum 4)#$(alnum 6)"
must_find "export line" run.sh "export DB_$PW=$(alnum 12)"
must_find "command prefix (PG$PW=... psql)" run.sh "PG$PW=$(alnum 12) psql -h db app"
must_find "query string" notes.md "https://db.example.test/login?user=app&$pw=$(alnum 12)"
must_find "quoted literal" app.ts "const $pw = \"$(alnum 12)\";"
must_find "quoted literal with \$" app.ts "const $pw = \"$(alnum 4)\$$(alnum 6)\";"
must_find "quoted literal starting with /" app.py "$pw = \"/$(alnum 10)\""
must_find "JSON value" config.json "{\"$pw\": \"$(alnum 12)\"}"
must_find "unquoted YAML" config.yaml "db:
  $pw: $(alnum 12)"
must_find "unquoted YAML with comment" compose.yml "  DB_$PW: $(alnum 12) # local"
human="$(rnd 'A-Z' 1)$(rnd 'a-z' 5)$(rnd '0-9' 4)!$(rnd 'a-z' 1)"   # shaped like a person's password
must_find "unquoted $pw: in a .txt file" creds.txt "$pw: $human"
must_find "unquoted $pw: in a *.example file" config.yml.example "db:
  $pw: $human"
must_find "unquoted $pw: in a *.tmpl template" values.yaml.tmpl "  $pw: $human"
must_find "unquoted $pw: in a Jinja *.j2 template" config.j2 "$pw: $human"
must_find "unquoted $pw: in a YAML heredoc of a shell script" setup.sh "cat > config.yml <<EOF
db:
  $pw: $human
EOF"
must_find "unquoted $pw: in a file without extension" Procfile.local "$pw: $human"
must_find "credentials in URL" app.ts "const url = \"postgres://app:$(alnum 12)@db.local/app\";"
must_find "env default literal (\${VAR:-literal})" .env "DB_$PW=\${DB_$PW:-$(alnum 12)}"

# REQ-033 allowlist: its exact fake lease tokens pass in its exact files only; a
# 4th value in the same file, or an allowed value in another file, is still found.
lease_file=packages/kernel/test/unit/story/schedule-lease.test.ts
lease_ok="01234567""89abcdef01234567""89abcdef"
must_pass "REQ-033 allowed fake lease token in its file" "$lease_file" "const TOKEN = \"$lease_ok\";"
# Two shuffles of the 16 hex digits: the entropy (4) stays above the rule's threshold.
hex_shuffle() { printf '%s\n' 0 1 2 3 4 5 6 7 8 9 a b c d e f | LC_ALL=C sort -R | tr -d '\n'; }
must_find "REQ-033 file, a 4th hex token" "$lease_file" "const TOKEN = \"$(hex_shuffle)$(hex_shuffle)\";"
must_find "REQ-033 allowed token in another file" packages/kernel/test/unit/story/other.test.ts "const TOKEN = \"$lease_ok\";"

must_pass "TypeScript schema (${pw}: z.string())" schema.ts "  $pw: z.string().min(12),"
must_pass "TypeScript expression (${pw}: process.env.X)" app.ts "  $pw: process.env.DB_$PW,"
must_pass "TypeScript type annotation (${pw}: string)" user.ts "  $pw: string;"
must_pass "JavaScript object field" login.mjs "  $pw: input.$pw,"
must_pass "Python type hint" models.py "    $pw: SecretStr"
must_pass "Go composite literal" user.go "		Pass""word: creds.Secret,"
must_pass "Rust struct initialiser" user.rs "        $pw: input_secret,"
must_pass "env reference" .env "DB_$PW=\${DB_$PW}"
must_pass "compose required variable" compose.yml "  DB_$PW: \${DB_$PW:?set it in the secret file}"
must_pass "command substitution" run.sh "export PG$PW=\$(cat \"\$HOME/.pgpass\")"
must_pass "angle-bracket placeholder" config.yaml "$pw: \"<generated>\""
must_pass "GitHub Actions expression" ci.yml "  $pw: \${{ secrets.DB_$PW }}"
must_pass "loader secret file path in prose" ADR.md "the role ${pw}s: \`~/.config/factory/db-admin.env\`, same modes"
must_pass "low-entropy test fixture" env.test.ts "const env = { ANTHROPIC_API_KEY: \"sk-ant-key\", GH_TOKEN: \"ghp_fake\" };"

echo "== hooks (.githooks)"
# The throwaway repository uses the kernel of this checkout through a link git ignores.
link_kernel() { mkdir -p "$1/packages" && ln -s "$root/packages/kernel" "$1/packages/kernel"; }
# No token of the caller's shell takes part: each canary sets the one it needs.
unset GH_TOKEN GITHUB_TOKEN GH_ENTERPRISE_TOKEN GITHUB_ENTERPRISE_TOKEN ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN
# Nor an identity of the caller's shell: each canary sets the one it needs.
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
G() { git -c user.email=canary@example.invalid -c user.name=canary "$@"; }
git init -q --bare "$work/remote.git"
git init -q -b main "$work/repo"
cd "$work/repo" || exit 1
cp -R "$root/.githooks" "$root/.gitleaks.toml" .
G config core.hooksPath .githooks
echo /packages >>.git/info/exclude
link_kernel .
G remote add origin ../remote.git
# `fx check secrets` runs in a factory project: a tracked `.factory` folder, in the linked worktree too.
mkdir .factory && echo "format: 1" >.factory/project.yaml
echo base >README && G add -A && G commit -qm init && G push -q origin main 2>/dev/null \
  && ok "clean commit and push" || ko "clean commit and push"
init=$(G rev-parse HEAD)

refused_commit() { # name, file, content
  printf '%s\n' "$3" >"$2"; G add "$2"
  if G commit -qm "$1" >/dev/null 2>&1; then ko "pre-commit lets through: $1"; G reset -q --hard HEAD~1; else ok "pre-commit refuses: $1"; G reset -q; fi
  rm -f "$2"
}
refused_commit "private key" key.txt "$(fake_key)"
refused_commit "AWS key" aws.cfg "$(fake_aws)"
refused_commit "env line" app.env "DB_$PW=$(alnum 12)"

# fx check secrets, next to gitleaks: the value of a known variable in plain prose, a form
# gitleaks has no rule for. The same file is committed when the variable is not set, so the
# refusal can only come from the kernel's scan.
known="plain-$(printf 'known-%.0s' 1 2 3 4)value"
printf 'a note about %s\n' "$known" >note.txt && G add note.txt
if out=$(GH_TOKEN="$known" G commit -qm known 2>&1); then ko "pre-commit lets through: the value of GH_TOKEN"; G reset -q --hard HEAD~1
else
  case "$out" in
    *"$known"*) ko "pre-commit prints the value of GH_TOKEN" ;;
    *SECRET_FOUND*GH_TOKEN*) ok "pre-commit refuses: the value of GH_TOKEN (fx check secrets), value not printed" ;;
    *) ko "pre-commit refuses the value of GH_TOKEN for another reason" ;;
  esac
fi
# `commit -a` and `commit <path>` give the hook a temporary index: that one must be scanned.
G reset -q && rm -f note.txt
printf 'a note about %s\n' "$known" >>README
if GH_TOKEN="$known" G commit -qam known >/dev/null 2>&1; then ko "pre-commit lets through: the value of GH_TOKEN with commit -a"; G reset -q --hard HEAD~1; else ok "pre-commit refuses: the value of GH_TOKEN with commit -a"; fi
if GH_TOKEN="$known" G commit -qm known README >/dev/null 2>&1; then ko "pre-commit lets through: the value of GH_TOKEN with commit <path>"; G reset -q --hard HEAD~1; else ok "pre-commit refuses: the value of GH_TOKEN with commit <path>"; fi
if G commit -qam note >/dev/null 2>&1; then ok "pre-commit passes the same text when no variable holds it"; G reset -q --hard HEAD~1; else ko "pre-commit refuses the same text when no variable holds it"; G reset -q --hard; fi
# Fail closed without the kernel.
rm packages/kernel && echo fine >fine.txt && G add fine.txt
if G commit -qm fine >/dev/null 2>&1; then ko "commit without the kernel"; G reset -q --hard HEAD~1; else ok "commit refused without the kernel"; G reset -q; fi
rm -f fine.txt && link_kernel .

# fx check emails (REQ-065). An address on a public mail domain, put together here.
at='@'
public_domain="gmail"".com"
private="canary.$(rnd 'a-z' 12)$at$public_domain"
refused_email() { # name, expected code, command...
  local name=$1 code=$2 out
  shift 2
  if out=$("$@" 2>&1); then ko "email guard lets through: $name"; return; fi
  case "$out" in
    *"$private"*) ko "email guard prints the address: $name" ;;
    *"$code"*) ok "email guard refuses: $name, address not printed" ;;
    *) ko "refused for another reason than $code: $name" ;;
  esac
}

echo fine >fine.txt && G add fine.txt
refused_email "commit with a private identity" EMAIL_IDENTITY G -c user.email="$private" commit -qm identity
G reset -q --hard origin/main
printf 'contact: %s\n' "$private" >contact.txt && G add contact.txt
refused_email "commit of a staged private address" EMAIL_FOUND G commit -qm address
G reset -q --hard origin/main

printf 'contact: %s\n' "$private" >contact.txt && G add contact.txt && G commit -q --no-verify -m address
refused_email "push of a private address committed with --no-verify" EMAIL_FOUND G push -q origin main
G reset -q --hard origin/main
echo fine >fine.txt && G add fine.txt && G -c user.email="$private" commit -q --no-verify -m identity
refused_email "push of a private identity committed with --no-verify" EMAIL_IDENTITY G push -q origin main
G reset -q --hard origin/main

refused_push() { # name, refspec
  if G push -q origin "$2" >/dev/null 2>&1; then ko "pre-push lets through: $1"; else ok "pre-push refuses: $1"; fi
}

# A commit made with --no-verify.
fake_aws >aws.cfg && G add aws.cfg && G commit -q --no-verify -m leak
refused_push "commit made with --no-verify" main
G reset -q --hard origin/main

# A commit written with commit-tree on a new branch (fx landing style).
G checkout -q -b story
printf 'DB_%s=%s\n' "$PW" "$(alnum 12)" >app.env && G add app.env
c=$(G commit-tree "$(G write-tree)" -p HEAD -m state) && G update-ref refs/heads/story "$c" && G reset -q --hard
refused_push "commit-tree commit, new branch" story
G checkout -q main && G branch -q -D story

# An evil merge: the conflict resolution adds the secret, committed with --no-verify.
G checkout -q -b side && echo side >README && G commit -qam side
G checkout -q main && echo main >README && G commit -qam main && G push -q origin main 2>/dev/null
G merge -q side >/dev/null 2>&1
{ echo merged; fake_aws; } >README && G add README && G commit -q --no-verify -m "merge side"
refused_push "merge whose conflict resolution adds a secret (--no-verify)" main
G reset -q --hard origin/main

# A two-parent merge built with commit-tree whose own tree adds the secret (land.ts style).
G checkout -q -b side2 && echo other >other.txt && G add other.txt && G commit -qm side2 && G checkout -q main
G read-tree side2 && fake_key >key.txt && G add key.txt
m=$(G commit-tree "$(G write-tree)" -p main -p side2 -m land) && G update-ref refs/heads/main "$m" && G reset -q --hard
refused_push "commit-tree merge whose tree adds a secret" main
G reset -q --hard origin/main

# Fail closed without the kernel, at the push.
echo fine >kernelless.txt && G add kernelless.txt && G commit -q --no-verify -m kernelless
rm packages/kernel
refused_push "push without the kernel" main
link_kernel . && G reset -q --hard origin/main

# The same hooks in a linked worktree.
G worktree add -q -b wtb "$work/wt" "$init" 2>/dev/null
link_kernel "$work/wt"
(
  cd "$work/wt" || exit 1
  fake_key >key.txt && G add key.txt
  if G commit -qm wt >/dev/null 2>&1; then exit 1; fi
)
[ $? -eq 0 ] && ok "pre-commit refuses in a linked worktree" || ko "pre-commit lets through in a linked worktree"

# Fail closed without gitleaks: PATH keeps git and the base tools only.
nogl="$work/bin"; mkdir -p "$nogl"
for tool in git sh sed grep mktemp cat rm dirname; do ln -s "$(command -v "$tool")" "$nogl/$tool"; done
echo fine >fine.txt && G add fine.txt
if PATH="$nogl" git -c user.email=c@example.invalid -c user.name=c commit -qm fine >/dev/null 2>&1; then ko "commit without gitleaks"; else ok "commit refused without gitleaks"; fi
G commit -qm fine >/dev/null 2>&1
if PATH="$nogl" git push -q origin main >/dev/null 2>&1; then ko "push without gitleaks"; else ok "push refused without gitleaks"; fi
G push -q origin main 2>/dev/null && ok "clean push" || ko "clean push"

# A commit that origin/main holds is never judged, also when the push goes to another remote:
# here an empty one, which holds nothing that `--without-remote` could leave out.
echo published >published.txt && G add published.txt
G -c user.email="$private" commit -q --no-verify -m published && G push -q --no-verify origin main
git init -q --bare "$work/mirror.git" && G remote add mirror ../mirror.git
G push -q mirror main >/dev/null 2>&1 && ok "push to another remote does not judge origin/main" || ko "push to another remote judges origin/main"

echo
if [ "$failures" -ne 0 ]; then echo "$failures canary check(s) failed."; exit 1; fi
echo "All canary checks passed."
