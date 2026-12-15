import { expect, it } from "vitest";
import {
  generatePassword,
  hashPassword,
  verifyPassword,
} from "../src/accounts/password";

it("hashes with PBKDF2-SHA256 at 100,000 iterations and a fresh salt", async () => {
  const a = await hashPassword("p".repeat(32)),
    b = await hashPassword("p".repeat(32));
  expect(a).toMatch(
    /^pbkdf2-sha256\$100000\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/,
  );
  expect(a).not.toBe(b);
  expect(await verifyPassword({ hash: a, password: "p".repeat(32) })).toBe(
    true,
  );
  expect(await verifyPassword({ hash: a, password: "q".repeat(32) })).toBe(
    false,
  );
  expect(generatePassword()).toMatch(/^[A-Za-z0-9_-]{32}$/);
});

it("refuses a malformed or cheapened stored hash", async () => {
  const good = await hashPassword("p".repeat(32));
  const [prefix, , salt, hash] = good.split("$");
  for (const stored of [
    "",
    "plain",
    `${prefix}$1$${salt}$${hash}`,
    `${prefix}$100000$${salt}`,
    `${prefix}$100000$${salt}$${hash}$extra`,
    `${prefix}$100000$${salt}$short`,
  ])
    expect(
      await verifyPassword({ hash: stored, password: "p".repeat(32) }),
    ).toBe(false);
});
