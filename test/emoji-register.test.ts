import { describe, expect, it } from "vitest";
import registered from "../src/discord-emoji-ids.json" with { type: "json" };
import {
  type EmojiFile,
  type EmojiRequest,
  emojiKey,
  pendingEmojis,
  registerEmojis,
} from "../src/emoji-register";
import { EMOJI_FAMILY_MEANING, EMOJI_MEANING } from "../src/emojis";

const images = import.meta.glob<string>("../assets/emojis/*.png", {
  eager: true,
  query: "?inline",
  import: "default",
});
const files: EmojiFile[] = Object.entries(images).map(([path, data]) => ({
  file: path.slice(path.lastIndexOf("/") + 1),
  bytes: Uint8Array.from(atob(data.slice(data.indexOf(",") + 1)), (byte) =>
    byte.charCodeAt(0),
  ),
}));
const applicationId = "100000000000000001";

/** An application that keeps its emoji in memory and logs every change. */
function application(names: string[] = []) {
  let next = 0;
  const items = names.map((name) => ({ id: `${++next}`, name }));
  const calls: string[] = [];
  const request: EmojiRequest = async (method, path, body) => {
    if (method === "GET") return { items: [...items] };
    if (method === "DELETE") {
      const at = items.findIndex((item) => path.endsWith(`/${item.id}`));
      calls.push(`delete ${items.splice(at, 1)[0]?.name}`);
      return null;
    }
    const item = { id: `${++next}`, name: (body as { name: string }).name };
    items.push(item);
    calls.push(`create ${item.name}`);
    return item;
  };
  return { items, calls, request };
}

describe("the emoji set", () => {
  const keys = files.map(({ file }) => emojiKey(file));
  const families = Object.keys(EMOJI_FAMILY_MEANING);

  it("has a file and an entry for every name, and a meaning for every file", () => {
    expect(
      Object.keys(EMOJI_MEANING).filter(
        (name) => !keys.includes(name) || !(name in registered.emojis),
      ),
    ).toEqual([]);
    expect(
      keys.filter(
        (key) =>
          !(key in EMOJI_MEANING) &&
          !families.some((prefix) => key.startsWith(prefix)),
      ),
    ).toEqual([]);
    for (let n = 0; n < 100; n++)
      expect(keys).toContain(`number_${String(n).padStart(2, "0")}`);
  });

  it("holds a deploy until every file's artwork has an id", async () => {
    const { ids } = await registerEmojis({
      applicationId,
      files,
      request: application().request,
    });
    expect(await pendingEmojis(files, ids)).toEqual([]);
    ids.emojis.clock = { id: "", name: "", animated: false };
    delete ids.emojis.drill?.art;
    ids.emojis.film!.art = "000000";
    expect((await pendingEmojis(files, ids)).sort()).toEqual([
      "clock",
      "drill",
      "film",
    ]);
  });
});

describe("registering emoji", () => {
  const old = [
    "sharpen",
    "sharpen_clock",
    "number_07",
    "sharpen_retired",
    "t0123456789_rivals",
  ];

  it("uploads beside the old artwork, deletes nothing and reruns without changes", async () => {
    const app = application(old);
    const first = await registerEmojis({
      applicationId,
      files,
      request: app.request,
    });
    expect(first.uploaded).toHaveLength(files.length);
    expect(first.deleted).toEqual([]);
    expect(app.items).toHaveLength(old.length + files.length);
    expect(first.ids.emojis.clock?.name).toMatch(/^sharpen_clock_[a-f\d]{6}$/);
    expect(first.ids.emojis.number_07?.name).toMatch(/^number_07_[a-f\d]{6}$/);
    for (const { name } of app.items)
      expect(name).toMatch(/^[a-zA-Z0-9_]{2,32}$/);
    app.calls.length = 0;
    const second = await registerEmojis({
      applicationId,
      files,
      request: app.request,
    });
    expect(app.calls).toEqual([]);
    expect(second.ids).toEqual(first.ids);
  });

  it("deletes only the earlier artwork of the set, and only when told to", async () => {
    const app = application(old);
    const run = { applicationId, files, request: app.request };
    const { ids } = await registerEmojis(run);
    const { deleted } = await registerEmojis({
      ...run,
      deleteOld: true,
      live: ids,
    });
    expect(deleted.sort()).toEqual(["number_07", "sharpen", "sharpen_clock"]);
    expect(app.items.map((item) => item.name)).toContain("sharpen_retired");
    expect(app.items.map((item) => item.name)).toContain("t0123456789_rivals");
  });

  it("deletes nothing on a first run or before the new ids are committed", async () => {
    const app = application(old);
    const run = { applicationId, files, request: app.request };
    await expect(registerEmojis({ ...run, deleteOld: true })).rejects.toThrow(
      "not uploaded yet",
    );
    expect(app.calls).toEqual([]);
    const { ids } = await registerEmojis(run);
    app.calls.length = 0;
    ids.emojis.clock!.id = "1";
    await expect(
      registerEmojis({ ...run, deleteOld: true, live: ids }),
    ).rejects.toThrow("sharpen_clock_");
    expect(app.calls).toEqual([]);
  });

  it.each([
    [`sharpen_${"a".repeat(20)}.png`, 24, "characters long"],
    ["sharpen_heavy.png", 256 * 1024 + 1, "bytes"],
  ])("names %s and why it cannot go up", async (file, size, reason) => {
    const app = application();
    const send = registerEmojis({
      applicationId,
      files: [...files, { file, bytes: new Uint8Array(size) }],
      request: app.request,
    });
    await expect(send).rejects.toThrow(file.replace(".png", "_"));
    await expect(send).rejects.toThrow(reason);
    expect(app.calls).toEqual([]);
  });

  it("uploads nothing when the application has no room for the whole set", async () => {
    const app = application(Array.from({ length: 1999 }, (_, i) => `e${i}`));
    await expect(
      registerEmojis({ applicationId, files, request: app.request }),
    ).rejects.toThrow("1 free places of 2000");
    expect(app.calls).toEqual([]);
  });

  it("refuses a file Discord would not take before it sends anything", async () => {
    const app = application();
    await expect(
      registerEmojis({
        applicationId,
        files: [{ file: "sharpen_bad.png", bytes: new Uint8Array(64) }],
        request: app.request,
      }),
    ).rejects.toThrow("Invalid emoji image");
    expect(app.calls).toEqual([]);
  });
});
