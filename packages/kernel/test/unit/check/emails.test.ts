import { describe, expect, it } from "vitest";
import {
  addressesIn,
  commitProblems,
  identityProblems,
  isAcceptedAddress,
  isAcceptedIdentity,
  maskAddresses,
  nextIdentityProblems,
} from "../../../src/check/emails.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { addressAt, PRIVATE_ADDRESS, PRIVATE_PARTS } from "../../support/private-address.ts";

interface Found {
  readonly address: string;
  readonly line: number;
}

/** The refused addresses of `text`, each with its line. */
function refused(text: string): Found[] {
  const found: readonly Found[] = addressesIn(text);
  return found.filter(({ address }) => !isAcceptedAddress(address)).map(({ address, line }) => ({ address, line }));
}

const ACCEPTED = [
  "123+ada@users.noreply.github.com",
  "noreply@github.com",
  "noreply@anthropic.com",
  "support@github.com",
  "git@github.com",
  "ada@example.com",
  "ada@example.org",
  "ada@example.net",
  "ada@mail.example.com",
  "ada@factory.example",
  "ada@factory.test",
  "ada@factory.invalid",
  "ada@factory.localhost",
  "ada@localhost",
  "user@1000.service",
  "NoReply@GitHub.com",
];

describe("REQ-065/S-1 the rule of the accepted addresses", () => {
  it("REQ-065/S-1/AC-1 refuses only the address on a public domain, with its line, and masks it", () => {
    const rows = (shown: string): string =>
      ["first line", `write to <${shown}>, please`, ...ACCEPTED, "name@1.0.0.resolution", "name@module.x", "name@latest"].join("\n");
    expect(refused(rows(PRIVATE_ADDRESS))).toEqual([{ address: PRIVATE_ADDRESS, line: 2 }]);
    expect(ACCEPTED.filter((address) => !isAcceptedAddress(address))).toEqual([]);
    expect(maskAddresses(rows(PRIVATE_ADDRESS))).toBe(rows("***@***"));
  });

  it("REQ-065/S-1/AC-1 refuses an address that only looks like an accepted one", () => {
    const lookalikes = [
      addressAt("ada", "github.com"),
      addressAt("ada", "anthropic.com"),
      addressAt("x.noreply", "github.com"),
      addressAt("ada", "notexample.com"),
      addressAt("ada", "example.com.evil.io"),
      addressAt("ada", "fake-users.noreply.github.com"),
      addressAt("ada", "mytest.io"),
      addressAt("ada", "service.io"),
      addressAt("token", "registry.npmjs.org"),
      addressAt("ada.b_c%d+tag-e", "mail.host-1.co.uk"),
    ];
    expect(refused(lookalikes.join("\n"))).toEqual(lookalikes.map((address, index) => ({ address, line: index + 1 })));
    expect(maskAddresses(lookalikes.join(" , "))).toBe(lookalikes.map(() => "***@***").join(" , "));
  });

  it("REQ-065/S-1/AC-2 accepts an identity with an accepted address", () => {
    for (const email of ["ada@example.com", "123+ada@users.noreply.github.com", "ada@localhost"]) {
      expect(isAcceptedIdentity(email), email).toBe(true);
      expect(identityProblems("abc1234", "author", email), email).toEqual([]);
    }
  });

  it("REQ-065/S-1/AC-2 refuses a private, a dotless, an empty and a missing address, with the two commands and no address", () => {
    const dotless = addressAt(PRIVATE_PARTS[0], "macbook");
    // The last two match no address pattern: a bare accepted domain, and a domain that reads as a package version.
    const identities = [PRIVATE_ADDRESS, dotless, "", undefined, "example.com", addressAt(PRIVATE_PARTS[0], "1.0.0.resolution")];
    for (const [index, email] of identities.entries()) {
      const named = `identity ${String(index)}`;
      expect(isAcceptedIdentity(email), named).toBe(false);
      const problems: readonly Problem[] = identityProblems("abc1234", "committer", email);
      expect(problems.map(({ code }) => code), named).toEqual(["EMAIL_IDENTITY"]);
      const message = problems.map((item) => item.message).join("\n");
      for (const part of [
        "abc1234",
        "committer",
        "***@***",
        'git config user.email "<id>+<name>@users.noreply.github.com"',
        "git commit --amend --reset-author",
      ]) {
        expect(message, named).toContain(part);
      }
      for (const part of [...PRIVATE_PARTS, "macbook", "1.0.0.resolution"]) expect(JSON.stringify(problems), named).not.toContain(part);
    }
  });
});

/** Who the message of `problem` names; the option `--reset-author` of the correcting command names nobody. */
function namedBy({ message }: Problem): string {
  const text = message.replaceAll("--reset-author", "");
  return ["committer", "author"].find((who) => text.includes(who)) ?? "nobody";
}

describe("REQ-075/S-1 an identity that holds more than one @", () => {
  const NOREPLY = "users.noreply.github.com";
  const ACCEPTED_IDENTITY = addressAt("123+ada", NOREPLY);
  const DOUBLED = addressAt(PRIVATE_ADDRESS, NOREPLY);

  it("REQ-075/S-1/AC-1 refuses an identity with two @, with the two commands and nothing of it", () => {
    const identities = [DOUBLED, addressAt(addressAt("ada", "example.com"), NOREPLY), addressAt("ada@", "example.com")];
    for (const [index, email] of identities.entries()) {
      const named = `identity ${String(index)}`;
      expect(isAcceptedIdentity(email), named).toBe(false);
      const problems: readonly Problem[] = identityProblems("abc1234", "author", email);
      expect(problems.map(({ code }) => code), named).toEqual(["EMAIL_IDENTITY"]);
      expect(problems.map(namedBy), named).toEqual(["author"]);
      const message = problems.map((item) => item.message).join("\n");
      for (const part of [
        "abc1234",
        "***@***",
        'git config user.email "<id>+<name>@users.noreply.github.com"',
        "git commit --amend --reset-author",
      ]) {
        expect(message, named).toContain(part);
      }
      for (const part of [...PRIVATE_PARTS, "ada", "example.com"]) expect(JSON.stringify(problems), named).not.toContain(part);
    }
    for (const email of [ACCEPTED_IDENTITY, addressAt("ada", "localhost")]) {
      expect(isAcceptedIdentity(email), email).toBe(true);
      expect(identityProblems("abc1234", "author", email), email).toEqual([]);
    }
  });

  it("REQ-075/S-1/AC-2 refuses each such identity of the next commit, author first", () => {
    const both: readonly Problem[] = nextIdentityProblems({ author: DOUBLED, committer: DOUBLED });
    expect(both.map(({ code }) => code)).toEqual(["EMAIL_IDENTITY", "EMAIL_IDENTITY"]);
    expect(both.map(namedBy)).toEqual(["author", "committer"]);
    const one: readonly Problem[] = nextIdentityProblems({ author: ACCEPTED_IDENTITY, committer: DOUBLED });
    expect(one.map(({ code }) => code)).toEqual(["EMAIL_IDENTITY"]);
    expect(one.map(namedBy)).toEqual(["committer"]);
    for (const part of PRIVATE_PARTS) expect(JSON.stringify([...both, ...one])).not.toContain(part);
  });

  it("REQ-075/S-1/AC-3 refuses a commit whose two headers hold such an identity, author first", () => {
    const raw = [
      `tree ${"a".repeat(40)}`,
      `author Ada <${DOUBLED}> 1700000000 +0000`,
      `committer Ada <${DOUBLED}> 1700000000 +0000`,
      "",
      "feat: a message with no address",
      "",
    ].join("\n");
    const problems: readonly Problem[] = commitProblems("abc1234", raw);
    expect(problems.map(({ code }) => code)).toEqual(["EMAIL_IDENTITY", "EMAIL_IDENTITY"]);
    expect(problems.map(namedBy)).toEqual(["author", "committer"]);
    for (const part of PRIVATE_PARTS) expect(JSON.stringify(problems)).not.toContain(part);
  });
});
