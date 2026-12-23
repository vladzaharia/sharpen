import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { PostKind } from "../src/core/module";
import { richMessage, webUrl } from "../src/discord-layout";
import { signServer } from "../src/server-link";
import { guildId, namespace, verifyPosted } from "./helpers";
import { outbound } from "./setup";

type Probe = {
  kinds: Map<string, PostKind>;
  publish(post: unknown): Promise<void>;
};

// Every kind the main post loop renders: what a render links to is decided by the loop alone.
const linksOf = async (name: string, known = false) => {
  outbound.mockImplementation(async () =>
    Response.json({ id: "100000000000000900" }),
  );
  const seen = new Map<string, string>();
  await runInDurableObject(
    namespace().getByName(name),
    async (instance, state) => {
      const probe = instance as unknown as Probe;
      if (known) state.storage.kv.put("guild-id", name);
      for (const kind of probe.kinds.keys()) {
        probe.kinds.set(kind, {
          ring: "ticket.night",
          chosenTime: true,
          render: () => {
            seen.set(kind, webUrl("/probe"));
            return richMessage(
              "Probe",
              ["line"],
              [
                {
                  type: 1,
                  components: [
                    {
                      type: 2,
                      style: 2,
                      label: "Probe",
                      custom_id: "sharpen:upcoming",
                    },
                  ],
                },
              ],
            );
          },
          phase: () => "p",
          edges: () => [],
        });
        state.storage.sql.exec(
          "INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt) VALUES (?, ?, '100000000000000003', ?, 0, 0)",
          `probe:${kind}`,
          kind,
          Date.now() + 600000,
        );
        verifyPosted(state.storage);
        const post = state.storage.sql
          .exec("SELECT * FROM posts WHERE id = ?", `probe:${kind}`)
          .toArray()[0];
        await probe.publish(post);
      }
    },
  );
  return seen;
};

describe("every post kind the loop renders", () => {
  it("links into the server it is posted in, signed", async () => {
    const seen = await linksOf(guildId, true);
    expect([...seen.keys()].sort()).toEqual(
      expect.arrayContaining(["ca-alert", "ca-status", "panel", "session"]),
    );
    for (const [kind, link] of seen)
      expect(link, kind).toBe(
        `https://sharpen.here/probe?guild=${guildId}&sig=${signServer(env.SESSION_SECRET, guildId)}`,
      );
  });
  it("links to no server when the Workshop does not know its own", async () => {
    const seen = await linksOf("member-directory");
    expect(seen.size).toBeGreaterThan(0);
    for (const [kind, link] of seen)
      expect(link, kind).toBe("https://sharpen.here/probe");
  });
});
