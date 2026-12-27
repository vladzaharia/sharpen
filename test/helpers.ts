import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { recordVerified, storedChannels } from "../src/core/slots";
import { sentence } from "../src/discord/parts";
import { outgoing } from "../src/pictures/spec";
import type { Interaction, Message } from "../src/protocol";
import type { Actor } from "../src/settings";
import type { Workshop } from "../src/workshop";
import { checkInteraction } from "./setup";

export const guildId = "100000000000000002";
export const channelId = "100000000000000003";
export const userId = "100000000000000004";
/** Every script on a sign-in page. Its forms post by themselves; these only add to them. */
export const ENTRY_SCRIPTS = [
  '<script src="/text-size.js">',
  '<script defer src="/entry/sign-in.js">',
  '<script defer src="/entry/theme.js">',
];
let sequence = 1000n;
/** A snowflake as Discord makes them: its time in the high bits, so an id made later is later. */
export const nextId = () =>
  (
    (BigInt(Math.max(Date.now() - 1420070400000, 23_842_000_000)) << 22n) +
    sequence++
  ).toString();
/** A valid message for tests concerned with delivery rather than rendering. */
export const deliveryMessage = (text: string) =>
  sentence({
    say: "Notice",
    note: text,
    buttons: [
      { type: 2, style: 2, label: "View notice", custom_id: "notice:view" },
    ],
  });
export function interaction(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: nextId(),
    application_id: "100000000000000001",
    token: "test-token",
    type: 2,
    guild_id: guildId,
    channel_id: channelId,
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    ...overrides,
  };
}
export function creation(
  slots = 3,
  extras: NonNullable<Interaction["data"]>["options"] = [],
) {
  return interaction({
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "32",
    },
    data: {
      name: "sharpen",
      options: [
        { name: "date", type: 3, value: "2030-01-08" },
        { name: "time", type: 3, value: "18:00" },
        { name: "description", type: 3, value: "Friday game" },
        { name: "slots", type: 4, value: slots },
        ...(extras ?? []),
      ],
    },
  });
}
export function action(
  id: string,
  kind: string,
  actor = userId,
  hollow = "radius-1_2",
): Interaction {
  return interaction({
    type: kind === "book" ? 5 : 3,
    member: {
      user: { id: actor, username: `Skater ${actor.slice(-3)}` },
      roles: [],
      permissions: "0",
    },
    data: {
      custom_id: `sharpen:${kind}:${id}`,
      components: [
        {
          type: 18,
          component: { type: 3, custom_id: "hollow", values: [hollow] },
        },
      ],
    },
  });
}
function getByName(name: string) {
  const stub = env.WORKSHOPS.getByName(name);
  return stub as DurableObjectStub<Workshop>;
}
export const namespace = () => ({ getByName });
export const workshop = () => getByName(guildId);
export const admin: Actor = {
  id: userId,
  name: "Operator",
  roles: [],
  permissions: "32",
};
export async function registerPlayer(id = userId, hollow = "radius-1_2") {
  const actor = {
    ...admin,
    id,
    name: `Skater ${id.slice(-3)}`,
    permissions: "0",
  };
  await workshop().profileMutation(actor, {
    requestId: crypto.randomUUID(),
    action: "profile-save",
    name: actor.name,
    number: "87",
    team: "Independent",
    preferredHollow: hollow,
    currentHollow: hollow,
    currentHollowConfirmed: true,
  });
}
// Legacy reservation tests start with registered players; registration itself is tested separately.
export async function registeredHandle(input: Interaction) {
  if (
    input.member &&
    /^(sharpen:book:|hollows:request-submit)/.test(input.data?.custom_id ?? "")
  ) {
    const actor = { ...admin, id: input.member.user.id, permissions: "0" };
    const profile = await workshop().profile(actor);
    if (!profile.registered_at) {
      const hollow = input.data?.components?.find(
        (c) => c.component?.custom_id === "hollow",
      )?.component?.values?.[0];
      await registerPlayer(actor.id, hollow);
    }
  }
  return checkInteraction(await workshop().handle(input));
}
export async function reservations(id: string) {
  return runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{
        slot: number;
        user_id: string;
        hollow_id: string;
        completed_at: number | null;
      }>("SELECT * FROM reservations WHERE session_id = ? ORDER BY slot", id)
      .toArray(),
  );
}
/** Counts the channels a test posts to as already checked in this server. */
export const verifyPosted = (storage: DurableObjectStorage) =>
  recordVerified(storage, [
    channelId,
    ...storedChannels(storage),
    ...storage.sql
      .exec<{ channel_id: string }>(
        "SELECT DISTINCT channel_id FROM posts WHERE channel_id IS NOT NULL",
      )
      .toArray()
      .map((row) => row.channel_id),
  ]);
export async function due() {
  await runInDurableObject(workshop(), (_instance, state) => {
    state.storage.sql.exec("UPDATE posts SET next_attempt = 0");
    state.storage.sql.exec("UPDATE replies SET next_attempt = 0");
    verifyPosted(state.storage);
  });
}
// Runs inside the object so the rejection stays local to the test.
export const failure = (run: (instance: Workshop) => Promise<unknown>) =>
  runInDurableObject(workshop(), async (instance) => {
    try {
      await run(instance);
      return "";
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

/** Turns Teams off the way the Settings switch stores it (kv `modules`). */
export const turnTeamsOff = (storage: Pick<DurableObjectStorage, "kv">) =>
  storage.kv.put("modules", { team: { on: false, at: 0, by: "test" } });
/** Turns Teams off in the test server's Workshop. */
export const teamsOff = (stub = workshop()) =>
  runInDurableObject(stub, (_instance, state) => turnTeamsOff(state.storage));

/** Records every channel a slot stores as checked in this server, as a checked save does. */
export const verifyStored = (stub = workshop()) =>
  runInDurableObject(stub, (_i, state) =>
    recordVerified(state.storage, [...storedChannels(state.storage)]),
  );

/** The words of what Discord was sent, with or without a file. */
export const sentText = (body: unknown) =>
  String((body instanceof FormData ? body.get("payload_json") : body) ?? "");
// The JSON Discord was sent: a message with a file travels as a form.
export function sentJson(body: unknown): Record<string, unknown> {
  const raw = body instanceof FormData ? body.get("payload_json") : body;
  return JSON.parse(String(raw)) as Record<string, unknown>;
}

/** The answer to a press, also where it was queued so that it can carry a picture. */
export async function shown(response: object): Promise<object> {
  const { type } = response as { type?: number };
  if (type !== 5 && type !== 6) return response;
  const [row] = await runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec<{ response: string }>(
        "SELECT response FROM replies ORDER BY rowid DESC LIMIT 1",
      )
      .toArray(),
  );
  const data = outgoing(JSON.parse(row?.response ?? "{}") as Message, false);
  return { type: 7, data: { ...data, flags: (data.flags ?? 0) | 64 } };
}

/** The answer to a press whose picture is drawn after the press is acknowledged. */
export async function delivered(
  stub: ReturnType<typeof workshop>,
  input: Interaction,
): Promise<string> {
  const direct = await stub.handle(input);
  const queued = await runInDurableObject(stub, (_, state) =>
    state.storage.sql
      .exec<{ response: string }>(
        "SELECT response FROM replies WHERE id = ?",
        input.id,
      )
      .toArray(),
  );
  return queued[0]?.response ?? JSON.stringify(direct);
}
