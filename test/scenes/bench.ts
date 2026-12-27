import { runInDurableObject } from "cloudflare:test";
import { vi } from "vitest";
import type { Core } from "../../src/core/module";
import type { Interaction, Message, ModalComponent } from "../../src/protocol";
import { stickPuckModule } from "../../src/stick-puck/module";
import { stickPuckTick } from "../../src/stick-puck/tick";
import { zonedEpoch } from "../../src/stick-puck/time";
import { due, interaction, nextId, workshop } from "../helpers";
import { formViolations } from "../message-rules";
import { checkInteraction, outbound } from "../setup";
import { swapModule } from "../team-stub";
import { CHANNELS, type Channel, CLUB, PEOPLE, type Person } from "./club";
import type { Shown } from "./scene";

/** One thing that came out: a message as it stands now, or a form over the message it was opened from. */
export interface Out {
  id: string;
  channel: string;
  message?: Message;
  form?: Form;
  time: number;
  edited?: boolean;
  /** When it was last edited. */
  editedAt?: number;
  private?: boolean;
  reader?: Person;
  files: Shown["files"];
}
type Form = { custom_id: string; title: string; components: Field[] };
type Field = { type: number; component?: Control };
type Control = {
  type: number;
  custom_id?: string;
  value?: string;
  options?: { value: string; default?: boolean }[];
  default_values?: { id: string }[];
};
type Pressed = {
  type: number;
  custom_id?: string;
  label?: string;
  components?: Pressed[];
  accessory?: Pressed;
};
type Options = NonNullable<Interaction["data"]>["options"];
type Answer = { type?: number; data?: Message | Form };

/** "2026-12-17T10:06" in Los Angeles, as Unix seconds. */
export const clock = (local: string) => {
  const [date = "", time = ""] = local.split("T");
  const at = zonedEpoch(date, `${time}:00`, "America/Los_Angeles");
  if (at === null) throw new Error(`${local} is not a time in Los Angeles`);
  return at;
};
const seconds = () => Math.floor(Date.now() / 1000);
const every = (parts: Pressed[] = []): Pressed[] =>
  parts.flatMap((part) => [
    part,
    ...every(part.components),
    ...(part.accessory ? [part.accessory] : []),
  ]);

/** Where Discord keeps a message's own picture: it names it by this address, never `attachment://`. */
const cdn = (on: { id: string; channel: string }) =>
  `https://cdn.discordapp.com/attachments/${on.channel}/${on.id}/`;
const moveAddresses = <T>(parts: T, from: string, to: string): T =>
  parts && JSON.parse(JSON.stringify(parts).replaceAll(`"${from}`, `"${to}`));
/** The names of the files a message shows. */
const shownFiles = (parts: unknown) =>
  [...JSON.stringify(parts ?? []).matchAll(/"attachment:\/\/([^"]+)"/g)].map(
    (found) => found[1] as string,
  );

/** The seeded club, and the ways Discord reaches it: a command, a press, a form, the alarm. */
export class Bench {
  /** Everything Discord was given, in the order it came out. */
  readonly out: Out[] = [];
  /** What the seed changed outside the storage, to be put back when the scene is over. */
  readonly undo: (() => void)[] = [];
  private readonly direct = new Map<string, Person>();

  /** The rinks' ice times, once the seed has some. */
  rinks?: Core["rinks"];

  constructor() {
    // The server takes its modules when it wakes, so this stands before the first word to it.
    this.undo.push(
      swapModule({
        ...stickPuckModule,
        tick: (core: Core) =>
          stickPuckTick({ ...core, rinks: this.rinks ?? core.rinks }),
      }),
    );
    outbound.mockImplementation((input, init) =>
      this.discord(String(input), init),
    );
  }

  /** Sets the clock: "2026-12-17T10:06" in Los Angeles. */
  at(local: string) {
    vi.setSystemTime(clock(local) * 1000);
  }

  /** Reads or writes the club's own storage, where no press leads. */
  inServer<T>(run: (core: Core, sql: SqlStorage) => T | Promise<T>) {
    return runInDurableObject(workshop(), (_, state) =>
      run({ storage: state.storage } as Core, state.storage.sql),
    );
  }

  /** Holds the server's own alarm: the scene's days are long past for the runtime, so each would ring at once, in between. */
  hold() {
    return runInDurableObject(workshop(), (_, { storage }) => {
      vi.spyOn(storage, "setAlarm").mockResolvedValue();
    });
  }

  /** Lets everything that is due go out. A post is planned by one pass and sent by the next. */
  async alarm(passes = 2) {
    for (let pass = 0; pass < passes; pass++) {
      await due();
      await runInDurableObject(workshop(), (server) => server.alarm());
    }
  }

  command(
    name: string,
    options: Options = [],
    who: Person = "Moreau",
    channel: Channel = "ice-owls",
    permissions = "0",
  ) {
    return this.handle(who, CHANNELS[channel], {
      type: 2,
      data: { name, options },
      permissions,
    });
  }

  /** Holds a message down and picks the entry with this name; `message` is what somebody wrote. */
  held(
    name: string,
    message: { author: Person; content: string },
    who: Person = "Moreau",
    channel: Channel = "ice-owls",
  ) {
    const target = String(nextId());
    return this.handle(who, CHANNELS[channel], {
      type: 2,
      data: {
        name,
        type: 3,
        target_id: target,
        resolved: {
          messages: {
            [target]: {
              content: message.content,
              author: {
                id: PEOPLE[message.author].id,
                username: message.author,
              },
              timestamp: new Date().toISOString(),
            },
          },
        },
      } as NonNullable<Interaction["data"]>,
    });
  }

  /** Presses the button, or chooses in the select, that has this label, custom id or beginning of one ("sharpen:reserve"), on the newest message that has it. */
  press(name: string, who: Person = "Moreau", values?: string[]) {
    for (const on of [...this.out].reverse()) {
      const part = every(on.message?.components as Pressed[]).find(
        (x) =>
          x.custom_id &&
          (x.label === name || `${x.custom_id}:`.startsWith(`${name}:`)),
      );
      if (part && (!on.reader || on.reader === who))
        return this.handle(who, on.channel, {
          type: 3,
          on,
          data: {
            custom_id: part.custom_id,
            ...(values && { values }),
          },
        });
    }
    throw new Error(`Nothing to press is called "${name}"`);
  }

  /** A press on a message as a reader still sees it, from before it was edited. */
  pressOn(on: Out | undefined, custom_id: string, who: Person = "Moreau") {
    if (!on) throw new Error("No such message");
    return this.handle(who, on.channel, {
      type: 3,
      on,
      data: { custom_id },
    });
  }

  /** A press on a control that a direct message the bench did not send carried. */
  pressDirect(custom_id: string, who: Person = "Moreau") {
    // A server's control is refused without a channel.
    const channel = custom_id.includes(":dm:") ? "" : CHANNELS["ice-owls"];
    return this.handle(who, channel, { type: 3, data: { custom_id } });
  }

  /** Sends the open form as it stands, with these fields changed, by their custom ids. */
  submit(
    fields: Record<string, string | string[]> = {},
    who: Person = "Moreau",
    permissions = "0",
  ) {
    const open = this.out.at(-1);
    if (!open?.form) throw new Error("No form is open");
    const components = open.form.components.flatMap(
      ({ type, component }): ModalComponent[] => {
        if (!component?.custom_id) return [];
        const given = fields[component.custom_id];
        const chosen =
          component.default_values?.map(({ id }) => id) ??
          component.options?.filter((x) => x.default).map((x) => x.value) ??
          [];
        return [
          {
            type,
            component: {
              type: component.type,
              custom_id: component.custom_id,
              ...(component.type === 4
                ? { value: String(given ?? component.value ?? "") }
                : { values: given === undefined ? chosen : [given].flat() }),
            },
          },
        ];
      },
    );
    // A person picked in a form arrives with the member Discord knows.
    const picked = Object.entries(PEOPLE).filter(([, one]) =>
      Object.values(fields).includes(one.id),
    );
    return this.handle(who, open.channel, {
      permissions,
      type: 5,
      data: {
        custom_id: open.form.custom_id,
        components,
        ...(picked.length && {
          resolved: {
            users: Object.fromEntries(
              picked.map(([name, { id }]) => [id, { id, username: name }]),
            ),
            members: Object.fromEntries(
              picked.map(([, { id, roles }]) => [
                id,
                { roles, permissions: "0" },
              ]),
            ),
          },
        }),
      },
    });
  }

  private async handle(
    who: Person,
    channel: string,
    {
      on,
      permissions = "0",
      ...input
    }: Pick<Interaction, "type" | "data"> & { on?: Out; permissions?: string },
  ) {
    const token = `token-${nextId()}`;
    const person = PEOPLE[who];
    const user = { id: person.id, username: who };
    // A direct message's button is pressed outside the server: by a user, with no guild.
    const direct = input.data?.custom_id?.includes(":dm:");
    const answer = checkInteraction(
      (await workshop()[direct ? "handleDm" : "handle"](
        interaction({
          ...input,
          token,
          channel_id: channel,
          ...(direct
            ? { user, guild_id: undefined, member: undefined }
            : { member: { user, roles: person.roles, permissions } }),
          ...(on && {
            message: {
              id: on.id,
              flags: on.message?.flags,
              timestamp: new Date(on.time * 1000).toISOString(),
              ...(on.editedAt && {
                edited_timestamp: new Date(on.editedAt * 1000).toISOString(),
              }),
              components: moveAddresses(
                on.message?.components,
                "attachment://",
                cdn(on),
              ) as never,
            },
          }),
        }),
      )) as Answer,
    );
    if (answer.type === 9) {
      const broken = formViolations(answer.data);
      if (broken.length) throw new Error(broken.join("; "));
      this.out.push({
        id: token,
        channel,
        reader: who,
        form: answer.data as Form,
        message: on?.message,
        edited: on?.edited,
        time: on?.time ?? seconds(),
        files: on?.files ?? {},
      });
    } else if (answer.type === 5 || answer.type === 6) {
      // The answer itself comes later, through the token: over the message pressed, or as one of its own.
      this.waiting.set(token, {
        channel,
        reader: who,
        on: answer.type === 6 ? on : undefined,
      });
      await this.alarm();
    } else if (answer.type === 7 && on) this.edit(on, answer.data as Message);
    else {
      const message = answer.data as Message;
      const own = ((message.flags ?? 0) & 64) !== 0;
      this.out.push({
        id: nextId(),
        channel,
        message,
        time: seconds(),
        private: own,
        ...(own && { reader: who }),
        files: {},
      });
    }
    return this.out.at(-1);
  }
  private readonly waiting = new Map<
    string,
    { channel: string; reader: Person; on?: Out }
  >();

  /** An edit shows the files it sends along, and the old ones it names by their address. No others. */
  private edit(old: Out, sent: Message, files: Shown["files"] = {}) {
    const own = cdn(old);
    const kept = moveAddresses(sent.components, own, "attachment://");
    const named = JSON.stringify(sent.components ?? []);
    const message = { ...sent, ...(kept && { components: kept }) };
    // The list of files belongs to the request that sent them: Discord refuses it on its own.
    const { attachments: _sent, ...before } = old.message as Message & {
      attachments?: unknown;
    };
    this.out.push({
      ...old,
      message: { ...before, ...message },
      edited: !old.private,
      editedAt: seconds(),
      files: !kept
        ? { ...old.files, ...files }
        : Object.fromEntries(
            shownFiles(kept).flatMap((file) => {
              const found = named.includes(`${own}${file}`)
                ? old.files[file]
                : files[file];
              return found ? [[file, found]] : [];
            }),
          ),
    });
  }

  /** Discord's side of every request the Worker makes. */
  private async discord(url: string, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const path = url.replace(/^https:\/\/discord\.com\/api(\/v\d+)?/, "");
    const { body, files } = await read(init?.body);
    // Discord names no file of a message that shows it in its parts.
    const attachments: never[] = [];
    const [, webhook, original] =
      /^\/webhooks\/\d+\/([^/]+)(\/messages\/@original)?/.exec(path) ?? [];
    if (webhook) {
      const wait = this.waiting.get(webhook);
      if (!wait || method === "DELETE")
        return new Response(null, { status: 204 });
      if (original && wait.on) this.edit(wait.on, body as Message, files);
      else
        this.out.push({
          id: nextId(),
          channel: wait.channel,
          reader: wait.reader,
          message: body as Message,
          time: seconds(),
          private: true,
          files,
        });
      return Response.json({ id: this.out.at(-1)?.id, attachments });
    }
    if (method === "POST" && path === "/users/@me/channels") {
      const { recipient_id } = body as { recipient_id: string };
      const reader = (Object.keys(PEOPLE) as Person[]).find(
        (name) => PEOPLE[name].id === recipient_id,
      );
      if (!reader) throw new Error(`No one in the club is ${recipient_id}`);
      const id = nextId();
      this.direct.set(id, reader);
      return Response.json({ id });
    }
    const [, channel = "", id] =
      /^\/channels\/(\d+)\/messages(?:\/(\d+))?$/.exec(path) ?? [];
    if (channel && method === "POST") {
      const reader = this.direct.get(channel);
      this.out.push({
        id: nextId(),
        channel,
        ...(reader && { reader }),
        message: body as Message,
        time: seconds(),
        files,
      });
      return Response.json({ id: this.out.at(-1)?.id, attachments });
    }
    if (channel && method === "PATCH") {
      const old = this.out.findLast((x) => x.id === id);
      if (!old) throw new Error(`No message ${id} to edit`);
      this.edit(old, body as Message, files);
      return Response.json({ id, attachments });
    }
    // A direct message's press asks who is pressing.
    const [, asked] = /^\/guilds\/\d+\/members\/(\d+)$/.exec(path) ?? [];
    const member = Object.entries(PEOPLE).find(([, one]) => one.id === asked);
    if (method === "GET" && member)
      return Response.json({
        user: { id: asked, username: member[0] },
        roles: member[1].roles,
      });
    // A press from another channel asks which channels its member may see: here, all of them.
    const [, guild, listed] =
      /^\/guilds\/(\d+)\/(roles|channels)$/.exec(path) ?? [];
    if (method === "GET" && guild)
      return Response.json(
        listed === "roles"
          ? [{ id: guild, permissions: "1024" }]
          : Object.values(CHANNELS).map((id) => ({ id })),
      );
    if (method === "DELETE") return new Response(null, { status: 204 });
    if (method === "PUT" && /\/pins\/\d+$/.test(path))
      return new Response(null, { status: 204 });
    // The read of Discord's line under a new pin; the scenes show none.
    if (method === "GET" && /^\/channels\/\d+\/messages\?/.test(path))
      return Response.json([]);
    throw new Error(`The bench has no answer for ${method} ${path}`);
  }

  /** What stands at the end of a scene, for the preview. */
  shown(what: Out[]): Shown {
    const last = what.at(-1);
    if (!last) throw new Error("Nothing came out of the scene");
    const direct = this.direct.get(last.channel);
    const room = (Object.keys(CHANNELS) as Channel[]).find(
      (name) => CHANNELS[name] === last.channel,
    );
    // Discord keeps each message's files to itself and the viewer keeps one set,
    // so a name two messages share is told apart by the message.
    const names = what.flatMap(({ files }) => Object.keys(files));
    const own = what.map((shown, index) => {
      let message = JSON.stringify(shown.message ?? null);
      const files = Object.fromEntries(
        Object.entries(shown.files).map(([name, file]) => {
          if (names.indexOf(name) === names.lastIndexOf(name))
            return [name, file];
          const renamed = `${index}-${name}`;
          message = message.replaceAll(
            `attachment://${name}"`,
            `attachment://${renamed}"`,
          );
          return [renamed, file];
        }),
      );
      return { ...shown, message: JSON.parse(message) ?? undefined, files };
    });
    return {
      me: PEOPLE[last.reader ?? "Moreau"].number,
      now: seconds(),
      place: direct
        ? { kind: "dm", name: "Sharpen" }
        : { kind: "channel", name: room ?? last.channel },
      messages: own.flatMap(({ message, time, edited, private: own }) =>
        message ? [{ message, time, edited, private: own }] : [],
      ),
      ...(last.form && { form: last.form }),
      files: Object.assign({}, ...own.map(({ files }) => files)),
      ...CLUB,
    };
  }
}

/** The payload of a request, and its files as data addresses. */
async function read(sent: BodyInit | null | undefined) {
  if (!(sent instanceof FormData))
    return { body: sent ? JSON.parse(String(sent)) : {}, files: {} };
  const files: Shown["files"] = {};
  for (const part of sent.values() as Iterable<string | File>)
    if (typeof part !== "string") {
      const bytes = Buffer.from(await part.arrayBuffer());
      files[part.name] = {
        url: `data:${part.type || "image/png"};base64,${bytes.toString("base64")}`,
      };
    }
  return { body: JSON.parse(String(sent.get("payload_json"))), files };
}

/**
 * A scene with stored data: `seed` fills the club (see club.ts), `act` does what the scene's people do. Shown is what
 * `act` returns, or the last thing that came out.
 */
export const stored = (
  seed: (bench: Bench) => Promise<unknown>,
  // biome-ignore lint/suspicious/noConfusingVoidType: an act that returns nothing shows the last thing
  act: (bench: Bench) => Promise<Out | Out[] | undefined | void>,
) => ({
  build: async () => {
    const bench = new Bench();
    try {
      await bench.hold();
      await seed(bench);
      const what = await act(bench);
      return bench.shown(what ? [what].flat() : bench.out.slice(-1));
    } finally {
      for (const undo of bench.undo) undo();
    }
  },
});
