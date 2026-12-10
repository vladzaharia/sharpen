import { ActionRowBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import { guildActor, managedServers } from "./auth";
import { webUrl } from "./discord-layout";
import { privateMessage, privateReply, richMessage } from "./discord-ui";
import { componentEmoji } from "./emojis";
import type { Env } from "./env";
import { InputError } from "./model";
import { type Interaction, isSnowflake, type MessageRows } from "./protocol";
import { type Actor, isAdmin } from "./settings";

// A link to the dashboard's equipment settings; callers show it only to someone who manages the server.
const settingsRows = (): MessageRows => [
  {
    type: 1,
    components: [
      {
        type: 2,
        style: 5,
        label: "Equipment settings",
        url: webUrl("/settings"),
      },
    ],
  },
];

export async function connectEquipment(
  actor: Actor,
  guildId: string,
  sourceGuildId: unknown,
  env: Env,
  requestId: unknown,
  confirmLeavePool?: string,
) {
  if (
    typeof requestId !== "string" ||
    (!isSnowflake(requestId) && !/^[a-f\d-]{36}$/i.test(requestId))
  )
    throw new InputError("This request is out of date.");
  if (!isAdmin(actor))
    throw new InputError("Only server managers can connect equipment pools.");
  let source: { id: string; guildId: string } | undefined;
  if (sourceGuildId && sourceGuildId !== "own") {
    if (!isSnowflake(sourceGuildId) || sourceGuildId === guildId)
      throw new InputError("Choose another server or own equipment.");
    const sourceActor = await guildActor({ id: actor.id }, sourceGuildId, env);
    if (!sourceActor || !isAdmin(sourceActor))
      throw new InputError("You must manage both servers to share equipment.");
    const descriptor = await env.WORKSHOPS.getByName(
      sourceGuildId,
    ).equipmentDescriptor(sourceActor, sourceGuildId);
    if (descriptor.exclusive)
      throw new InputError("That server permanently uses its own equipment.");
    source = descriptor;
  }
  return env.WORKSHOPS.getByName(guildId).connectEquipment(
    actor,
    guildId,
    source,
    requestId,
    confirmLeavePool,
  );
}

export async function equipmentInteraction(
  i: Interaction,
  env: Env,
): Promise<object | null> {
  const custom = i.data?.custom_id ?? "";
  const match = /^sharpen:equipment(?::(\d{1,3}))?$/.exec(custom);
  const leave = /^sharpen:equipment-leave:(\d+)$/.exec(custom);
  if (
    i.type !== 3 ||
    (!match && !leave && custom !== "sharpen:equipment-select")
  )
    return null;
  if (!i.member || !i.guild_id)
    return privateReply("Use this control in a server.", [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: "Open Sharpen",
            url: webUrl("/"),
          },
        ],
      },
    ]);
  const actor: Actor = {
    id: i.member.user.id,
    name: i.member.nick || i.member.user.username || i.member.user.id,
    roles: i.member.roles,
    permissions: i.member.permissions ?? "0",
  };
  if (!isAdmin(actor))
    return privateReply("Only server managers can connect equipment pools.", [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "My profile",
            custom_id: "profile:view",
          },
        ],
      },
    ]);
  const workshop = env.WORKSHOPS.getByName(i.guild_id);
  let pool = await workshop.equipmentDescriptor(actor, i.guild_id);
  if (
    custom === "sharpen:equipment-select" &&
    i.data?.values?.[0] === "own" &&
    pool.shared
  ) {
    return privateMessage(
      richMessage(
        "Leave shared equipment for good?",
        [
          "This server will use its own rings. It cannot share equipment again. The shared pool keeps its ring counts and history.",
        ],
        [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 4,
                label: "Leave permanently",
                custom_id: `sharpen:equipment-leave:${pool.epoch}`,
              },
              {
                type: 2,
                style: 2,
                label: "Keep sharing",
                custom_id: "sharpen:equipment",
              },
            ],
          },
        ],
      ),
    );
  }
  if (leave || custom === "sharpen:equipment-select") {
    if (leave && Number(leave[1]) !== pool.epoch && !pool.exclusive)
      return privateReply(
        "The equipment pool changed. Open equipment settings again.",
        settingsRows(),
      );
    await connectEquipment(
      actor,
      i.guild_id,
      leave ? "own" : i.data?.values?.[0],
      env,
      i.id,
      leave ? pool.id : undefined,
    );
    pool = await workshop.equipmentDescriptor(actor, i.guild_id);
  }
  if (pool.exclusive) {
    const message = richMessage(
      "Own equipment",
      ["Sharing permanently disabled."],
      settingsRows(),
    );
    return i.message?.flags && i.message.flags & 64
      ? { type: 7, data: message }
      : privateMessage(message);
  }
  const servers = (await managedServers({ id: actor.id }, env)).filter(
    (server) => server.manager && !server.member && server.id !== i.guild_id,
  );
  const pages = Math.max(1, Math.ceil(servers.length / 23));
  const page = Math.min(Number(match?.[1] ?? 0), pages - 1);
  const options = servers.slice(page * 23, (page + 1) * 23);
  const select = new StringSelectMenuBuilder()
    .setCustomId("sharpen:equipment-select")
    .setPlaceholder("Choose equipment pool")
    .addOptions(
      {
        label: "Own equipment",
        value: "own",
        default: pool.members.length === 1,
      },
      ...options.map((server) => ({
        label: `Share with ${server.name}`.slice(0, 100),
        value: server.id,
        emoji: componentEmoji("pool"),
      })),
    );
  const rows: MessageRows = [
    new ActionRowBuilder<StringSelectMenuBuilder>()
      .addComponents(select)
      .toJSON(),
  ];
  if (pages > 1)
    rows.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Previous",
          custom_id: `sharpen:equipment:${Math.max(0, page - 1)}`,
          disabled: page === 0,
        },
        {
          type: 2,
          style: 2,
          label: "Next",
          custom_id: `sharpen:equipment:${page + 1}`,
          disabled: page === pages - 1,
        },
      ],
    });
  const message = richMessage(
    "Equipment pool",
    pool.members.length > 1 ? [`Shared · ${pool.members.length} servers`] : [],
    rows,
  );
  return i.message?.flags && i.message.flags & 64
    ? { type: 7, data: message }
    : privateMessage(message);
}
