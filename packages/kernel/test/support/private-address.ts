/**
 * Refused e-mail addresses, assembled at run time so that no test file holds one: the guard of REQ-065 judges its own tests.
 * They are invented and belong to nobody.
 */
const PRIVATE_NAME = "fx-nobody-065";

export function addressAt(name: string, domain: string): string {
  return [name, domain].join("@");
}

/** An address on a public mail domain. */
export const PRIVATE_ADDRESS = addressAt(PRIVATE_NAME, "gmail.com");

/** The two parts of `PRIVATE_ADDRESS`: no output holds either of them. */
export const PRIVATE_PARTS = [PRIVATE_NAME, "gmail.com"] as const;
