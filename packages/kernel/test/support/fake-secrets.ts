/**
 * Fake secrets, one per pattern id of `src/check/secrets.ts`, assembled at run time so that no test file holds one.
 */
export const GITHUB_SECRET = ["ghp", "a1B2".repeat(9)].join("_");
export const FINE_GRAINED_SECRET = ["github", "pat", "c3D4_".repeat(6)].join("_");
export const NPM_SECRET = ["npm", "e5F6".repeat(9)].join("_");
export const ANTHROPIC_SECRET = ["sk", "ant", "api03", "g7_H".repeat(10)].join("-");
export const GOOGLE_API_SECRET = ["AI", "za", "i9_J-".repeat(7)].join("");
export const GOOGLE_OAUTH_SECRET = ["GOCSPX", "k1_L".repeat(7)].join("-");
export const AWS_SECRET = ["AK", "IA", "M2N3".repeat(4)].join("");

const KEY_LABEL = ["RSA", "PRIVATE", "KEY-----"].join(" ");

/** The header of a private key, with no body. */
export const KEY_HEADER = `-----BEGIN ${KEY_LABEL}`;

/** A private key whose 64-character body repeats `letter`; with no footer. */
export function privateKey(letter: string): string {
  return `${KEY_HEADER}\n${letter.repeat(64)}`;
}

/** A database URL, up to its host. */
export function databaseUrl(user: string, password: string): string {
  return ["postgres", "://", user, ":", password, "@localhost"].join("");
}

/** A value for `GH_TOKEN` that has the form of no pattern. */
export const PLAIN_VALUE = ["plain", "value", "of", "a", "token"].join("-");

/** The allow file, and a text of it with one fault: the reason has 9 characters. */
export const ALLOW_FILE = ".factory/security/secret-scan-allow.yaml";
export const MALFORMED_ALLOW = [
  "format: 1",
  "allow:",
  `  - fingerprint: "sha256:${"0".repeat(64)}"`,
  "    reason: too short",
  "    expires: 2999-01-01",
  "",
].join("\n");
