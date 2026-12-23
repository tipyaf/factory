import { describe, expect, it } from "vitest";
import { diffInputs, findSecrets, maskSecrets, SECRET_PATTERNS, secretFingerprint, secretProblems, secretRules, type SecretFinding, type SecretInput } from "../../../src/check/secrets.ts";
import type { Problem } from "../../../src/spec/read.ts";
import {
  ALLOW_FILE,
  ANTHROPIC_SECRET,
  AWS_SECRET,
  databaseUrl,
  FINE_GRAINED_SECRET,
  GITHUB_SECRET,
  GOOGLE_API_SECRET,
  GOOGLE_OAUTH_SECRET,
  KEY_HEADER,
  NPM_SECRET,
  PLAIN_VALUE,
  privateKey,
} from "../../support/fake-secrets.ts";

const TODAY = "2026-12-23";
const YESTERDAY = "2026-12-22";

/** The rules of a well-formed allow file. */
function rulesOf(env: Readonly<Record<string, string>> = {}, allowText?: string) {
  const result = secretRules({ env, allowText, today: TODAY });
  if ("problems" in result) throw new Error(result.problems.map((item: Problem) => item.message).join("\n"));
  return result.rules;
}

function allowFile(entries: readonly { readonly secret: string; readonly expires: string }[]): string {
  const rows = entries.flatMap(({ secret, expires }) => [
    `  - fingerprint: "${secretFingerprint(secret)}"`,
    "    reason: an invented value of the documentation",
    `    expires: ${expires}`,
  ]);
  return ["format: 1", "allow:", ...rows, ""].join("\n");
}

function input(name: string, text: string, line = 1): SecretInput {
  return { name, file: true, line, text };
}

describe("REQ-057/S-1 what a secret is", () => {
  it("REQ-057/S-1/AC-1 finds one secret per pattern, with its line and fingerprint, and never reports the value", () => {
    // The text of each secret, and the texts its match may cover: the spec leaves open whether the dashes of a key header
    // and the host of a URL belong to the match.
    const key = privateKey("A");
    // A single quote is legal in the user information of a URL.
    const quotedPassword = ["pa", "sswordOf14"].join("'");
    const quotedUrls = [databaseUrl("app", quotedPassword), databaseUrl(["o", "neil"].join("'"), "hunter22")];
    // A slash should be written `%2F`, but a client may accept it as it is.
    const slashPassword = ["x12", "sw0rdOf15"].join("/pa");
    const slashUrl = databaseUrl("app", slashPassword);
    const body = "A".repeat(64);
    const keys = [
      [KEY_HEADER, "Proc-Type: 4,ENCRYPTED", "DEK-Info: AES-128-CBC,0123456789ABCDEF", "", body].join("\n"),
      [KEY_HEADER, "Version: GnuPG v2", "Comment: ", "", body].join("\r\n"),
      [KEY_HEADER, body].join("\\r\\n"),
      [KEY_HEADER, "Proc-Type: 4,ENCRYPTED", "", body].join("\\\\r\\\\n"),
    ];
    // The default of a variable is a real password, not a placeholder.
    const defaults = [":-", "-", ":=", "="].map((sign) => databaseUrl("app", ["${PGPASS", "s3cretPw99zQ}"].join(sign)));
    // So is the quoted default of a TypeScript expression, also behind another variable, in a JSON text and after a user with a default.
    const quotedDefaults = ['?? "s3cretPw99zQ"', '|| "s3cretPw99zQ"', "??'s3cretPw99zQ'", "|| `s3cretPw99zQ`", '|| process.env["PW"] ?? "s3cretPw99zQ"', String.raw`?? \"s3cretPw99zQ\"`, '?? "s3cretPw99zQ@/}"'].map((rest) =>
      databaseUrl("app", `\${process.env.PGPASS ${rest}}`.replace(" ??'", "??'")),
    );
    quotedDefaults.push(databaseUrl('${process.env.PGUSER ?? "app"}', '${process.env.PGPASS ?? "s3cretPw99zQ"}'));
    const cases: readonly (readonly [id: string, secret: string, matched: readonly string[]])[] = [
      ["private-key", key, [key, key.replace(/^-+/, "")]],
      ...keys.map((text) => ["private-key", text, [text]] as const),
      ["github-token", GITHUB_SECRET, [GITHUB_SECRET]],
      ["github-fine-grained-token", FINE_GRAINED_SECRET, [FINE_GRAINED_SECRET]],
      ["anthropic-key", ANTHROPIC_SECRET, [ANTHROPIC_SECRET]],
      ["google-api-key", GOOGLE_API_SECRET, [GOOGLE_API_SECRET]],
      ["google-oauth-secret", GOOGLE_OAUTH_SECRET, [GOOGLE_OAUTH_SECRET]],
      ["aws-access-key", AWS_SECRET, [AWS_SECRET]],
      ["npm-token", NPM_SECRET, [NPM_SECRET]],
      ...[databaseUrl("", "hunter22"), databaseUrl("app", ["pa", "word"].join("$$")), slashUrl, ...quotedUrls, ...defaults, ...quotedDefaults, databaseUrl("app", "hunter22").replace("://", "ql+asyncpg://")].map(
        (url) => ["database-url", url, [url.replace("localhost", ""), url]] as const,
      ),
    ];
    expect(new Set(cases.map(([id]) => id))).toEqual(new Set(SECRET_PATTERNS.map((pattern: { readonly id: string }) => pattern.id)));

    // Each secret is on the second and last line of a text that starts at line 5 of its file; no line break follows it,
    // since a key body may take in white space.
    const inputs = cases.map(([id, secret], index) => input(`src/${id}-${String(index)}.txt`, `first\n${secret}`, 5));
    const findings = findSecrets(inputs, rulesOf());
    expect(findings.map(({ detector, kind, name, file, line }: SecretFinding) => ({ detector, kind, name, file, line }))).toEqual(
      cases.map(([id], index) => ({ detector: id, kind: "pattern", name: `src/${id}-${String(index)}.txt`, file: true, line: 6 })),
    );
    for (const [index, [id, , matched]] of cases.entries()) {
      expect(matched.some((text) => secretFingerprint(text) === findings[index]?.fingerprint), id).toBe(true);
    }

    const problems = secretProblems(findings);
    expect(problems).toHaveLength(cases.length);
    expect(problems[1 + keys.length]).toMatchObject({
      code: "SECRET_FOUND",
      path: "src/github-token-5.txt",
      line: 6,
      message: `src/github-token-5.txt holds a secret: pattern github-token`,
    });
    const reported = JSON.stringify([findings, problems]);
    for (const secret of [...cases.map(([, value]) => value), body, "hunter22", "s3cretPw99zQ", ["pa", "word"].join("$$"), quotedPassword, slashPassword]) {
      expect(reported).not.toContain(JSON.stringify(secret).slice(1, -1));
    }
    for (const url of quotedUrls) {
      const masked = maskSecrets(url, rulesOf()).text;
      expect(masked).toContain("[masked:database-url]");
      for (const password of [quotedPassword, "hunter22"]) expect(masked).not.toContain(password);
    }
    // Each fingerprint is slow on purpose, and this test needs about 40 of them.
  }, 30_000);

  it("REQ-057/S-1/AC-1 finds a known value once, as its variable, and in its JSON-escaped form", () => {
    const quoted = ["quoted", "value-of-a-token"].join('"');
    const sixteen = "s".repeat(16);
    const rules = rulesOf({ GH_TOKEN: GITHUB_SECRET, ANTHROPIC_AUTH_TOKEN: quoted, GITHUB_TOKEN: sixteen });
    const escaped = JSON.stringify(quoted).slice(1, -1);
    const label: SecretInput = { name: "pull request body", file: false, line: 1, text: `a\nb ${GITHUB_SECRET} c` };

    const findings = findSecrets([label, input("steps.jsonl", JSON.stringify({ detail: quoted }), 3), input("a.txt", sixteen)], rules);
    expect(findings).toEqual([
      { detector: "GH_TOKEN", kind: "variable", fingerprint: secretFingerprint(GITHUB_SECRET), name: "pull request body", file: false, line: 2 },
      { detector: "ANTHROPIC_AUTH_TOKEN", kind: "variable", fingerprint: secretFingerprint(escaped), name: "steps.jsonl", file: true, line: 3 },
      { detector: "GITHUB_TOKEN", kind: "variable", fingerprint: secretFingerprint(sixteen), name: "a.txt", file: true, line: 1 },
    ]);

    const problems = secretProblems(findings);
    expect(problems[0]).toMatchObject({
      code: "SECRET_FOUND",
      line: 2,
      message: `pull request body holds a secret: the value of GH_TOKEN`,
    });
    expect(problems[0]?.path).toBeUndefined();
    const reported = JSON.stringify([findings, problems]);
    for (const secret of [GITHUB_SECRET, escaped, quoted, sixteen]) expect(reported).not.toContain(secret);
  });

  it("REQ-057/S-1/AC-1 finds nothing in a bare key header, a placeholder URL or a short value", () => {
    const short = "t".repeat(15);
    const placeholders = ["${PASSWORD}", "${PASSWORD:?not set}".replace(/ /g, "_"), "${config.db.password}", "${PASSWORD:-}", "$PASSWORD", "<password>", "{password}"];
    // A port, then a path with an `@`: no password.
    const ports = ["postgres://localhost:5432/db?owner=a@b.example", "mongodb://one:27017,two:27017/db?owner=a@b.example"];
    // A default that is empty or shorter than a password, and the default of a port or of a user.
    const harmless = ['?? ""', "|| ''", '?? "ab"', "|| undefined"].map((rest) => databaseUrl("app", `\${process.env.PGPASS ${rest}}`));
    harmless.push(databaseUrl("app", "${PGPASS??''}"), databaseUrl("app", "${PGPASS||''}"), databaseUrl('${process.env.PGUSER ?? "app"}', "${PGPASS}"));
    harmless.push(["postgres", '://localhost:${process.env.PGPORT ?? "5432"}/db?owner=a@b.example'].join(""));
    const texts = [`${KEY_HEADER}\n`, `${KEY_HEADER}\nProc-Type: 4,ENCRYPTED\n\n`, ...placeholders.map((password) => databaseUrl("app", password)), ...ports, ...harmless, short];
    expect(findSecrets(texts.map((text) => input("a.txt", text)), rulesOf({ GH_TOKEN: short }))).toEqual([]);
  });

  it("REQ-057/S-1/AC-1 a long hostile text is scanned in a short time", () => {
    const body = `${KEY_HEADER}\n${"A".repeat(50)}`;
    const scheme = ["postgres", "://"].join("");
    const texts = [
      `${body}${" ".repeat(60_000)}A`,
      `${body}${"\\".repeat(60_000)}nA`,
      `${body}${"\\n".repeat(30_000)}A`,
      `${scheme}app:${"${".repeat(30_000)}`,
      `${scheme}app:\${${"||'".repeat(20_000)}`,
      `${scheme}app:\${a ??${" ".repeat(60_000)}`,
      `${scheme}\${ `.repeat(5_000),
      `${scheme}\${a}`.repeat(5_000),
      `${scheme}app:\${a||'bcd'} `.repeat(3_000),
    ];
    for (const text of texts) {
      const start = performance.now();
      findSecrets([input("a.txt", text)], rulesOf());
      expect.soft(performance.now() - start, text.slice(0, 120)).toBeLessThan(3_000);
    }
  }, 120_000);

  it("REQ-057/S-1/AC-1 the allow file covers a live pattern match only, never a known value or an expired entry", () => {
    const allowText = allowFile([
      { secret: NPM_SECRET, expires: TODAY },
      { secret: GITHUB_SECRET, expires: "2027-01-31" },
      { secret: AWS_SECRET, expires: YESTERDAY },
    ]);
    const rules = rulesOf({ GH_TOKEN: GITHUB_SECRET }, allowText);
    const findings = findSecrets([input("npm.txt", NPM_SECRET), input("gh.txt", GITHUB_SECRET), input("aws.txt", AWS_SECRET)], rules);
    expect(findings.map(({ detector, kind, name }: SecretFinding) => [detector, kind, name])).toEqual([
      ["GH_TOKEN", "variable", "gh.txt"],
      ["aws-access-key", "pattern", "aws.txt"],
    ]);
  });
});

describe("REQ-057/S-1 masks, diffs and the allow file", () => {
  it("REQ-057/S-1/AC-2 masks each secret, gives one mask to an overlap and leaves a clean text unchanged", () => {
    const separate = maskSecrets(`a ${GITHUB_SECRET} b\n${NPM_SECRET} c\n`, rulesOf());
    expect(separate.text).toBe("a [masked:github-token] b\n[masked:npm-token] c\n");
    expect(separate.findings.map((finding: SecretFinding) => finding.detector)).toEqual(["github-token", "npm-token"]);

    // The known value holds a pattern match, then a pattern match goes on after the known value: nothing of either is left.
    for (const value of [`${PLAIN_VALUE}.${GITHUB_SECRET}`, GITHUB_SECRET.slice(0, 24)]) {
      const text = value.includes(GITHUB_SECRET) ? value : GITHUB_SECRET;
      const overlap = maskSecrets(`a ${text} b`, rulesOf({ GH_TOKEN: value }));
      expect(overlap.text).toBe("a [masked:GH_TOKEN] b");
      expect(overlap.findings.map((finding: SecretFinding) => finding.kind)).toEqual(["variable"]);
    }

    const clean = "nothing to mask\r\nhere \n";
    expect(maskSecrets(clean, rulesOf({ GH_TOKEN: PLAIN_VALUE }))).toEqual({ text: clean, findings: [] });
  });

  it("REQ-057/S-1/AC-2 gives one input per run of added lines, with the new path and line, reading each hunk by its counts", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,5 +1,6 @@",
      " one",
      `-${GITHUB_SECRET}`,
      "--- old",
      "+two",
      "+++ b/src/other.ts",
      " three",
      " four",
      "+five",
      "@@ -20,2 +21,3 @@ function f() {",
      " six",
      "+seven",
      " eight",
      "diff --git a/src/new.ts b/src/new.ts",
      "new file mode 100644",
      "index 0000000..3333333",
      "--- /dev/null",
      "+++ b/src/new.ts",
      "@@ -0,0 +1 @@",
      "+nine",
      "\\ No newline at end of file",
      "",
    ].join("\n");
    const inputs = diffInputs(diff);
    expect(inputs.map((item: SecretInput) => ({ ...item, text: item.text.replace(/\n$/, "") }))).toEqual([
      { name: "src/a.ts", file: true, line: 2, text: "two\n++ b/src/other.ts" },
      { name: "src/a.ts", file: true, line: 6, text: "five" },
      { name: "src/a.ts", file: true, line: 22, text: "seven" },
      { name: "src/new.ts", file: true, line: 1, text: "nine" },
    ]);
  });

  it("REQ-057/S-1/AC-2 a malformed allow file gives one problem per fault and no rules, and never the value", () => {
    const good = secretFingerprint("an invented value");
    // Computed apart, with Python: the allow file of a project keeps this form.
    expect(good).toBe("scrypt:3d4562a97d81ab6dc13549ad359e77d57beb0f4031306cdd00b2326c2e103d39");
    expect(secretFingerprint("a\r\nb")).toBe(secretFingerprint("a\nb"));
    const allowText = [
      "format: 1",
      "allow:",
      `  - { fingerprint: "${good}", reason: "123456789", expires: 2027-01-31 }`,
      `  - { fingerprint: "${good}", reason: "a long enough reason", expires: 2027-01-31, owner: Ada }`,
      `  - { fingerprint: "${NPM_SECRET}", reason: "a long enough reason", expires: 2027-01-31 }`,
      "",
    ].join("\n");
    const result = secretRules({ env: {}, allowText, today: TODAY });
    expect(result).not.toHaveProperty("rules");
    const problems = "problems" in result ? result.problems : [];
    expect(problems.map((item: Problem) => [item.code, item.path])).toEqual(Array.from({ length: 3 }, () => ["SECRET_ALLOW_INVALID", ALLOW_FILE]));
    const messages = problems.map((item: Problem) => item.message).join("\n");
    for (const key of ["reason", "owner", "fingerprint"]) expect(messages).toContain(key);
    expect(JSON.stringify(result)).not.toContain(NPM_SECRET);

    // An entry of the old form is refused, and the message says how to renew it.
    const oldText = `format: 1\nallow:\n  - { fingerprint: "sha256:${"0".repeat(64)}", reason: "a long enough reason", expires: 2027-01-31 }\n`;
    const old = secretRules({ env: {}, allowText: oldText, today: TODAY });
    expect(old).not.toHaveProperty("rules");
    expect("problems" in old ? old.problems.map((item: Problem) => item.message) : []).toEqual([expect.stringMatching(/`scrypt:`.*renew an old `sha256:` entry.*fx check secrets --json/)]);

    // A token written as a key is a fault like any other unknown key, and is not quoted either.
    const keyText = `format: 1\nallow:\n  - { fingerprint: "${good}", reason: "a long enough reason", expires: 2027-01-31, ${NPM_SECRET}: 1 }\n`;
    const secretKey = secretRules({ env: {}, allowText: keyText, today: TODAY });
    expect(secretKey).not.toHaveProperty("rules");
    const keyProblems = "problems" in secretKey ? secretKey.problems : [];
    expect(keyProblems.map((item: Problem) => [item.code, item.path])).toEqual([["SECRET_ALLOW_INVALID", ALLOW_FILE]]);
    expect(JSON.stringify(secretKey)).not.toContain(NPM_SECRET);
  });

  it("REQ-057/S-1/AC-2 refuses an allow entry whose expiry is not a real day", () => {
    const result = secretRules({ env: {}, allowText: allowFile([{ secret: NPM_SECRET, expires: "2027-02-30" }]), today: TODAY });
    expect(result).not.toHaveProperty("rules");
    const problems = "problems" in result ? result.problems : [];
    expect(problems.map((item: Problem) => item.code)).toEqual(["SECRET_ALLOW_INVALID"]);
    expect(problems[0]?.message).toContain("expires");
  });
});
