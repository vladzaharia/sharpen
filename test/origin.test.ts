import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { forServer, webUrl, withWebOrigin } from "../src/discord-layout";
import { labelCode, labelUrl } from "../src/labels";
import { CANONICAL_ORIGIN } from "../src/origin";
import { dmRows } from "../src/team/dm";
import { namespace } from "./helpers";

describe("canonical origin", () => {
  it("is the origin of generated label and Discord links", () => {
    expect(CANONICAL_ORIGIN).toBe("https://sharpen.here");
    expect(labelUrl("0123456789AB")).toBe(
      "https://sharpen.here/s/0123456789AB",
    );
    expect(webUrl("/apps/sharpening", "123")).toBe(
      "https://sharpen.here/apps/sharpening?guild=123",
    );
  });
  it("accepts label URLs on allowed origins and refuses other hosts", () => {
    const allowed = [CANONICAL_ORIGIN, "http://127.0.0.1:8813"];
    expect(labelCode(labelUrl("0123456789ab"), allowed)).toBe("0123456789AB");
    expect(labelCode("http://127.0.0.1:8813/s/0123456789AB", allowed)).toBe(
      "0123456789AB",
    );
    expect(labelCode("https://sharpen.example/s/0123456789AB", allowed)).toBe(
      undefined,
    );
    expect(
      labelCode("https://sharpen.here.evil.example/s/0123456789AB", allowed),
    ).toBe(undefined);
    expect(labelCode("https://sharpen.here/s/short", allowed)).toBe(undefined);
  });
});

describe("links the bot posts carry the server", () => {
  const guild = "100000000000000555";
  it("through the one link function, in a server and in a direct message", () => {
    expect(withWebOrigin(undefined, guild, () => webUrl("/dashboard"))).toBe(
      `https://sharpen.here/dashboard?guild=${guild}`,
    );
    const link = withWebOrigin(undefined, guild, () => dmRows())[0]
      ?.components[0];
    expect(link && "url" in link && link.url).toBe(
      `https://sharpen.here/?guild=${guild}`,
    );
    expect(webUrl("/")).toBe("https://sharpen.here/");
  });
  it("outside an interaction, from the server the storage belongs to", async () => {
    const stub = namespace().getByName("links-for-server");
    await runInDurableObject(stub, async (_, state) => {
      expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
        "https://sharpen.here/games/g1",
      );
      state.storage.kv.put("guild-id", guild);
      expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
        `https://sharpen.here/games/g1?guild=${guild}`,
      );
      state.storage.kv.put("guild-id", "not-a-server");
      expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
        "https://sharpen.here/games/g1",
      );
    });
  });
});
