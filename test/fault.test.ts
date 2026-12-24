import { runInDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { DiscordError } from "../src/discord";
import { fault } from "../src/fault";
import { workshop } from "./helpers";

const caught = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error;
  }
};

it("says why the database refused and nothing a person wrote", async () => {
  const [missing, twice] = await runInDurableObject(workshop(), (_, state) => {
    const { sql } = state.storage;
    sql.exec("CREATE TABLE notes (id TEXT PRIMARY KEY)");
    const add = () => sql.exec("INSERT INTO notes VALUES (?)", "Bring tape");
    add();
    return [
      fault(caught(() => sql.exec("SELECT absent FROM notes"))),
      fault(caught(add)),
    ];
  });
  expect(missing).toMatch(/no such column: absent/);
  expect(twice).toMatch(/UNIQUE constraint failed: notes.id/);
  expect(twice).not.toContain("Bring tape");
  expect(fault(new TypeError("Bring tape"))).toBe("TypeError");
  expect(fault(new Error("SQLITE_ERROR: Bring tape"))).toBe("Error");
  expect(fault("Bring tape")).toBe("string");
  expect(fault(new DiscordError(429, 1000))).toBe(
    "Error: Discord request failed (429)",
  );
  expect(fault(new Error("Bring tape. Discord request failed (429)"))).toBe(
    "Error",
  );
});
