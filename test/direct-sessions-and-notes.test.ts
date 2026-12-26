import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, expect, it } from "vitest";
import { HOLLOW_CATALOG } from "../src/hollows";
import type { Interaction } from "../src/protocol";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import {
  action,
  channelId,
  creation,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const outsider = "100000000000000301";
const channels = (hidden: boolean) =>
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (/\/members\/\d+$/.test(url))
      return Response.json({
        roles: [],
        user: { id: outsider, username: "Outsider" },
      });
    if (url.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: "1024" }]);
    if (url.endsWith("/channels"))
      return Response.json([
        {
          id: channelId,
          permission_overwrites: hidden
            ? [{ id: guildId, type: 0, allow: "0", deny: "1024" }]
            : [],
        },
      ]);
    return Response.json({ id: nextId() });
  });
const inServer = (custom_id: string, id: string): Interaction =>
  interaction({
    id: nextId(),
    type: 3,
    channel_id: "100000000000000999",
    member: { user: { id, username: "Someone" }, roles: [], permissions: "0" },
    message: { id: nextId(), flags: 32768 | 64 },
    data: { custom_id },
  });
const inDm = (custom_id: string, id: string) => {
  const {
    guild_id: _g,
    member: _m,
    ...rest
  } = interaction({ id: nextId(), type: 3, data: { custom_id } });
  return { ...rest, user: { id, username: "Outsider" } };
};
const replies = () =>
  runInDurableObject(workshop(), (_, state) =>
    JSON.stringify(
      state.storage.sql.exec("SELECT response FROM replies").toArray(),
    ),
  );

it("the sessions in a direct message are those of the presser's own channels", async () => {
  const event = creation();
  await registeredHandle(event);
  await registeredHandle(action(event.id, "book"));
  const said = (answer: unknown) => JSON.stringify(answer);
  // Nobody pressed yet.
  channels(true);
  const first = said(
    await workshop().handleDm(
      inDm(`sharpen:dm:${guildId}:-:sessions`, outsider),
      "https://sharpen.example",
    ),
  );
  // Closed to him in the server as well.
  const own = said(
    await workshop().handle(inServer("sharpen:upcoming", outsider)),
  );
  // Somebody who may read the channel presses in the server.
  channels(false);
  const allowed = said(
    await workshop().handle(inServer("sharpen:upcoming", userId)),
  );
  // Each session in the direct message leads to its post.
  const messageId = nextId();
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec("UPDATE posts SET message_id = ?", messageId);
  });
  const linked = said(
    await workshop().handleDm(
      inDm(`sharpen:dm:${guildId}:-:sessions`, userId),
      "https://sharpen.example",
    ),
  );
  expect(linked).toContain(
    `](https://discord.com/channels/${guildId}/${channelId}/${messageId})`,
  );
  // The channel is closed to the outsider all the time.
  channels(true);
  const after = said(
    await workshop().handleDm(
      inDm(`sharpen:dm:${guildId}:-:sessions`, outsider),
      "https://sharpen.example",
    ),
  );
  const name = "session to come";
  expect(first).not.toContain(name);
  expect(own).not.toContain(name);
  expect(allowed).toContain(name);
  expect(after).not.toContain(name);
});

it("asks for a hollow from a direct message with the server's own form", async () => {
  await registeredHandle(creation());
  await registerPlayer(userId, "radius-1_2");
  channels(false);
  const send = async (custom_id: string, hollow?: string) => {
    const input = inDm(custom_id, userId);
    return JSON.stringify(
      await workshop().handleDm(
        hollow
          ? {
              ...input,
              type: 5,
              data: {
                custom_id,
                components: [
                  {
                    type: 18,
                    component: {
                      type: 3,
                      custom_id: "hollow",
                      values: [hollow],
                    },
                  },
                ],
              },
            }
          : input,
        "https://sharpen.example",
      ),
    );
  };
  const form = await send(`sharpen:dm:${guildId}:-:request`);
  expect(form).toContain('"type":9');
  // The coming days are read from the channels this person can see.
  expect(form).toContain("For a session");
  expect(form).toContain(`sharpen:dm:${guildId}:-:request-submit`);
  const kept = await send(
    `sharpen:dm:${guildId}:-:request-submit`,
    "radius-5_16",
  );
  expect(kept).toContain("You asked for 5/16″");
  const requests = await runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec("SELECT user_id, hollow_id FROM requests").toArray(),
  );
  expect(requests).toEqual([{ user_id: userId, hollow_id: "radius-5_16" }]);
});

it("two people pressing at once each see their own channels", async () => {
  await registeredHandle(creation());
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith("/roles"))
      return Response.json([{ id: guildId, permissions: "1024" }]);
    if (url.endsWith("/channels"))
      return Response.json([
        {
          id: channelId,
          permission_overwrites: [
            { id: outsider, type: 1, allow: "0", deny: "1024" },
          ],
        },
      ]);
    return Response.json({ id: nextId() });
  });
  const [reader, other] = await Promise.all(
    [userId, outsider].map((id) =>
      workshop().handle(inServer("sharpen:upcoming", id)),
    ),
  );
  const name = "session to come";
  expect(JSON.stringify(reader)).toContain(name);
  expect(JSON.stringify(other)).not.toContain(name);
});

it("a request's note has a limit, also in its first line", async () => {
  const me: Actor = {
    id: outsider,
    name: "Outsider",
    roles: [],
    permissions: "0",
  };
  await registerPlayer(me.id);
  channels(false);
  const open = (await workshop().player(me, "sharpening")) as unknown as {
    hollows: { id: string; available: boolean }[];
  };
  const hollow =
    open.hollows.find((one) => !one.available)?.id ?? HOLLOW_CATALOG[0]?.id;
  const ask = async (note: string) =>
    JSON.stringify(
      await workshop().playerAction(me, {
        requestId: crypto.randomUUID(),
        action: "request-hollow",
        hollow,
        note,
      }),
    );
  const long = await ask(`For ${"x".repeat(300_000)}\nplease`);
  const stored = await runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec("SELECT LENGTH(note) AS size FROM requests")
      .toArray(),
  );
  expect(stored).toEqual([]);
});

it("with Sharpening off, Cancel does not speak of taking a slot", async () => {
  const event = creation();
  await registeredHandle(event);
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("server-brand", { name: "Ice Owls", icon: null });
    state.storage.kv.put("modules", {
      sharpening: { on: false, at: 0, by: "test" },
    });
  });
  const press = async (custom_id: string) =>
    JSON.stringify(await workshop().handle(inServer(custom_id, userId)));
  expect(await press(`sharpen:cancel:${event.id}`)).toContain(
    "The Ice Owls closed their sharpening. Nothing was cancelled",
  );
  expect(await press(`sharpen:reserve:${event.id}`)).toContain(
    "No slot was taken",
  );
});

it("with Sharpening off, a person never seen before is refused in words", async () => {
  await registeredHandle(creation());
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("server-brand", { name: "Ice Owls", icon: null });
    state.storage.kv.put("modules", {
      sharpening: { on: false, at: 0, by: "test" },
    });
  });
  const reply = await workshop().handle(
    inServer("sharpen:reserve:none", "100000000000000099"),
  );
  expect(JSON.stringify(reply)).toContain("closed their sharpening");
});
