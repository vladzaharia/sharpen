import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { LABELS_PER_DAY, LABELS_PER_SERVER, Profiles } from "../src/profiles";
import { guildId, namespace, workshop } from "./helpers";

const seed = (sql: SqlStorage, count: number, createdAt: number) =>
  sql.exec(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO skate_labels (code, label, created_at, id, batch_id)
     SELECT printf('%012d', ? + i), 'Skates', ?, hex(randomblob(16)), 'seed' FROM n`,
    count,
    createdAt % 1_000_000,
    createdAt,
  );

describe("label limits", () => {
  it("allows a day's worth and then asks to wait", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const profiles = new Profiles(state.storage.sql);
      seed(state.storage.sql, LABELS_PER_DAY - 1, Date.now());
      profiles.createLabels(1, "last");
      expect(() => profiles.createLabels(1, "over")).toThrow("tomorrow");
    });
  });

  it("counts every label the server has made", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const profiles = new Profiles(state.storage.sql);
      seed(state.storage.sql, LABELS_PER_SERVER, 1);
      expect(() => profiles.createLabels(1, "over")).toThrow("limit");
    });
  });

  it("claims a batch in one call and keeps a code another server holds apart", async () => {
    const registry = namespace().getByName("label-directory");
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    const held = "0123456789AB";
    expect(
      await registry.claimLabels("100000000000000999", [
        { code: held, labelId: first },
      ]),
    ).toEqual([held]);
    const [code] = await registry.claimLabels(guildId, [
      { code: held, labelId: second },
    ]);
    expect(code).not.toBe(held);
    expect(await registry.resolveLabel(String(code))).toBe(guildId);
  });
});
