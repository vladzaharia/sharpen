import { describe, expect, it } from "vitest";
import { databaseIdFrom, migrationArgs } from "../scripts/deploy-accounts.ts";

describe("account migrations in deploy", () => {
  it("applies the accounts migrations to the named database before deploying", () => {
    const list = JSON.stringify([
      { uuid: "1f0e…", name: "sharpen-accounts" },
      { uuid: "x", name: "other" },
    ]);
    expect(databaseIdFrom(list, "sharpen-accounts")).toBe("1f0e…");
    expect(migrationArgs("1f0e…")).toEqual([
      "d1",
      "migrations",
      "apply",
      "1f0e…",
      "--dir",
      "migrations/accounts",
    ]);
    expect(() => databaseIdFrom("[]", "sharpen-accounts")).toThrow(
      "Create the sharpen-accounts database before deploying.",
    );
  });
});
