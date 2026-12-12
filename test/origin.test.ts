import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { forServer, webUrl, withWebOrigin } from "../src/discord-layout";
import { publicUrl } from "../src/hosts";
import { hostRedirect } from "../src/index";
import { labelCode, labelUrl } from "../src/labels";
import { CANONICAL_ORIGIN } from "../src/origin";
import { signServer } from "../src/server-link";
import { dmRows } from "../src/team/dm";
import { namespace } from "./helpers";

describe("canonical origin", () => {
  it("is the origin of generated label and Discord links", () => {
    expect(CANONICAL_ORIGIN).toBe("https://sharpen.here");
    expect(labelUrl("0123456789AB")).toBe(
      "https://sharpen.here/s/0123456789AB",
    );
    expect(webUrl("/apps/sharpening", "100000000000000555")).toBe(
      `https://grind.sharpen.here/?guild=100000000000000555&sig=${signServer(env.SESSION_SECRET, "100000000000000555")}`,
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
  const signed = `?guild=${guild}&sig=${signServer(env.SESSION_SECRET, guild)}`;
  it("through the one link function, in a server and in a direct message", () => {
    expect(withWebOrigin(undefined, guild, () => webUrl("/dashboard"))).toBe(
      `https://frontoffice.sharpen.here/${signed}`,
    );
    const link = withWebOrigin(undefined, guild, () => dmRows())[0]
      ?.components[0];
    expect(link && "url" in link && link.url).toBe(
      `https://go.sharpen.here/${signed}`,
    );
    expect(webUrl("/")).toBe("https://go.sharpen.here/");
  });
  it("never puts anything but a snowflake in a link", () => {
    for (const value of ["abc", "1&sig=x", `${guild}\r\n`, "<script>"])
      expect(webUrl("/", value), value).toBe("https://go.sharpen.here/");
  });
  it("outside an interaction, from the server the storage belongs to", async () => {
    const stub = namespace().getByName("links-for-server");
    await runInDurableObject(stub, async (_, state) => {
      state.storage.kv.put("guild-id", guild);
      expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
        `https://frontoffice.sharpen.here/games/g1${signed}`,
      );
      state.storage.kv.put("guild-id", "not-a-server");
      expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
        "https://frontoffice.sharpen.here/games/g1",
      );
    });
  });
  it("never borrows the configured server: a storage with none links to none", async () => {
    const stub = namespace().getByName("member-directory");
    await runInDurableObject(stub, async (_, state) => {
      expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
        "https://frontoffice.sharpen.here/games/g1",
      );
    });
  });
  it("a fresh Workshop is not seeded with a server", async () => {
    await runInDurableObject(
      namespace().getByName("100000000000000002"),
      async (_, state) => {
        expect(state.storage.kv.get("guild-id")).toBeUndefined();
        expect(forServer(state.storage, () => webUrl("/games/g1"))).toBe(
          "https://frontoffice.sharpen.here/games/g1",
        );
      },
    );
  });
});

describe("every Discord link kind", () => {
  const guild = "100000000000000555";
  const game = "0b1e4f0a-1c2d-4e3f-8a9b-0123456789ab";
  const kinds: [string, string, string][] = [
    ["dashboard page", "/league", "frontoffice.sharpen.here"],
    ["dashboard home", "/dashboard", "frontoffice.sharpen.here"],
    ["Game Day game", `/apps/gameday/${game}`, "rally.sharpen.here"],
    ["Game Day", "/apps/gameday", "rally.sharpen.here"],
    ["Player app", "/apps/player/profile", "stride.sharpen.here"],
    ["Sharpening", "/apps/sharpening", "grind.sharpen.here"],
    ["home and launcher", "/", "go.sharpen.here"],
    ["sign-in", "/signin", "auth.sharpen.here"],
  ];
  it.each(kinds)(
    "%s lands on its owning host and is not redirected",
    (_, path, host) => {
      const url = withWebOrigin(undefined, guild, () => webUrl(path));
      expect(new URL(url).host).toBe(host);
      expect(hostRedirect(new Request(url), new URL(url)), url).toBeNull();
    },
  );
  it("a scanner label's address lands on its owning host and is not redirected", () => {
    const url = publicUrl("/s/0123456789AB", CANONICAL_ORIGIN);
    expect(new URL(url).host).toBe("grind.sharpen.here");
    expect(hostRedirect(new Request(url), new URL(url))).toBeNull();
  });
  it("one origin keeps every link as it is", () => {
    for (const [, path] of kinds)
      expect(
        withWebOrigin("http://127.0.0.1:8813", undefined, () => webUrl(path)),
      ).toBe(`http://127.0.0.1:8813${path}`);
  });
});
