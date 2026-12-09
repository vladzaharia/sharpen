import {
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { HOLLOW_CHANGE_ORDER, HOLLOW_CHANGE_RULE, passes } from "./copy";
import { escapeMarkdown, richMessage, webUrl } from "./discord-layout";
import {
  componentEmoji,
  hollowRingEmoji,
  hollowTextEmoji,
  numberEmoji,
  textEmoji,
} from "./emojis";
import {
  HOLLOW_CATALOG,
  hollowImage,
  hollowLabel,
  playerHollow,
} from "./hollows";
import type { Profile, Team } from "./profiles";
import type { Message, MessageRows } from "./protocol";
import { WORK_GRACE_SECONDS } from "./session-state";

const input = (
  id: string,
  label: string,
  value: string,
  max: number,
  required = true,
) => {
  const field = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(1)
    .setMaxLength(max)
    .setRequired(required);
  if (value) field.setValue(value);
  return new LabelBuilder().setLabel(label).setTextInputComponent(field);
};
export function registrationModal(
  profile: Profile,
  continuation = "",
  teams: Team[] = [],
) {
  const hollow = new StringSelectMenuBuilder()
    .setCustomId("preferred_hollow")
    .setRequired(false)
    .setMinValues(0)
    .setMaxValues(1)
    .addOptions(
      HOLLOW_CATALOG.map((h) => ({
        label: h.label,
        value: h.id,
        emoji: hollowRingEmoji(h.id),
        default: playerHollow(profile) === h.id,
      })),
    );
  const choices = [...teams]
    .sort(
      (a, b) =>
        Number(b.id === profile.team?.id) - Number(a.id === profile.team?.id),
    )
    .slice(0, 24);
  const team = new StringSelectMenuBuilder()
    .setCustomId("team")
    .setRequired(true)
    .addOptions(
      ...choices.map((t) => ({
        label: t.name,
        value: t.id,
        default: !profile.person.team_override && t.id === profile.team?.id,
        ...(t.logo_emoji_id
          ? {
              emoji: { id: t.logo_emoji_id, name: t.logo_emoji_name ?? "team" },
            }
          : {}),
      })),
      {
        label: "Other / Independent",
        value: "custom",
        default: !profile.team || Boolean(profile.person.team_override),
      },
    );
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`profile:register${continuation ? `:${continuation}` : ""}`)
      .setTitle(profile.registered_at ? "Edit Profile" : "Register")
      .addLabelComponents(
        input("name", "Name", profile.person.name, 80),
        input("number", "Jersey number", profile.person.number, 2),
        new LabelBuilder().setLabel("Team").setStringSelectMenuComponent(team),
        input(
          "team_override",
          "Custom team",
          profile.person.team_override,
          80,
          false,
        ),
        new LabelBuilder()
          .setLabel("Hollow")
          .setStringSelectMenuComponent(hollow),
      )
      .toJSON(),
  };
}
export function profileMessage(
  profile: Profile,
  continuation = "",
  guildId = "",
  operator = false,
): Message {
  const team = profile.person.team_override ? null : profile.team;
  const hollow = playerHollow(profile);
  const rows: MessageRows = [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: profile.registered_at ? 2 : 1,
          label: profile.registered_at ? "Edit Profile" : "Register",
          custom_id: "profile:edit",
          emoji: componentEmoji("register"),
        },
        {
          type: 2,
          style: 2,
          label: "History",
          custom_id: "profile:history:0",
          emoji: componentEmoji("history"),
        },
        {
          type: 2,
          style: 2,
          label: "View Sessions",
          custom_id: "sharpen:upcoming",
          emoji: componentEmoji("calendar"),
        },
        {
          type: 2,
          style: 2,
          label: "Open Profile",
          custom_id: "profile:activity",
          emoji: componentEmoji("dashboard"),
        },
      ],
    },
  ];
  if (operator) {
    rows.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Manage Rings",
          custom_id: "hollows:manage",
        },
        { type: 2, style: 2, label: "Teams", custom_id: "teams:list" },
        {
          type: 2,
          style: 2,
          label: "Statistics",
          custom_id: "sharpen:stats:overview",
        },
        {
          type: 2,
          style: 2,
          label: "Hollow Requests",
          custom_id: "hollows:requests",
        },
      ],
    });
    rows.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 5,
          label: "Open Dashboard",
          url: webUrl("/dashboard", guildId || undefined),
        },
      ],
    });
  }
  if (continuation === "request")
    rows.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 1,
          label: "Request a Hollow",
          custom_id: "hollows:request",
          emoji: componentEmoji("request"),
        },
      ],
    });
  if (continuation.startsWith("reserve:"))
    rows.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 1,
          label: "Choose Hollow",
          emoji: componentEmoji("radius_ring"),
          custom_id: `sharpen:reserve:${continuation.slice(8)}`,
        },
      ],
    });
  const upcoming = profile.reservations
    .filter(
      (r) =>
        !r.cancelled &&
        !r.completed_at &&
        r.starts_at + WORK_GRACE_SECONDS > Date.now() / 1000,
    )
    .slice(0, 5);
  if (upcoming.length)
    rows.unshift({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: "profile:reservation",
          placeholder: "My reservations",
          options: upcoming.map((r) => ({
            label: r.description.slice(0, 100),
            value: r.session_id,
            description: hollowLabel(r.hollow_id).slice(0, 100),
            emoji: hollowRingEmoji(r.hollow_id),
          })),
        },
      ],
    });
  return richMessage(
    `${textEmoji("people")} ${profile.person.name ? escapeMarkdown(profile.person.name) : "My Profile"}`,
    [
      ...(profile.person.number
        ? [
            `${numberEmoji(profile.person.number)} · ${team?.logo_emoji_id ? `<:${team.logo_emoji_name}:${team.logo_emoji_id}> ` : `${textEmoji("team")} `}${escapeMarkdown(profile.team_name)}`,
          ]
        : ["Registration required"]),
      `Hollow: ${hollow ? hollowTextEmoji(hollow) : "Not set"}`,
      ...(profile.preferred_hollow &&
      profile.current_hollow &&
      profile.preferred_hollow !== profile.current_hollow
        ? [
            `${textEmoji("warning")} ${HOLLOW_CHANGE_RULE} next time. ${HOLLOW_CHANGE_ORDER}`,
          ]
        : []),
      ...upcoming.map(
        (r) =>
          `${textEmoji("reserved")} <t:${r.starts_at}:f> · ${r.session_starts_at <= Date.now() / 1000 ? "In progress · " : ""}${escapeMarkdown(r.description)} · ${hollowTextEmoji(r.hollow_id)}${r.hollow_change ? ` · ${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE}` : ""}`,
      ),
      `**${profile.used_hollows.reduce((n, h) => n + h.completed, 0)} sharpenings**`,
      ...profile.history
        .slice(0, 5)
        .map(
          (h) =>
            `<t:${Math.floor(h.created_at / 1000)}:d> · ${hollowTextEmoji(h.hollow_id)} · ${escapeMarkdown(h.description)}`,
        ),
      ...(profile.used_hollows.length
        ? [
            `Used: ${profile.used_hollows.map((h) => hollowTextEmoji(h.hollow_id)).join(" · ")}`,
          ]
        : []),
    ],
    rows,
    team?.logo_emoji_id
      ? [
          {
            url: `https://cdn.discordapp.com/emojis/${team.logo_emoji_id}.png`,
            description: team.name,
          },
        ]
      : hollow
        ? [
            {
              url: hollowImage(hollow),
              description: hollowLabel(hollow),
            },
          ]
        : [],
  );
}
export function historyMessage(profile: Profile, page: number): Message {
  const offset =
    Math.min(
      Math.max(0, page),
      Math.max(0, Math.ceil(profile.history.length / 10) - 1),
    ) * 10;
  return richMessage(
    "Sharpening History",
    profile.history.length
      ? profile.history
          .slice(offset, offset + 10)
          .map(
            (h) =>
              `<t:${Math.floor(h.created_at / 1000)}:f> · ${hollowTextEmoji(h.hollow_id)}\n${escapeMarkdown(h.description)}${h.passes_per_blade ? ` · ${passes(Math.round(h.passes_per_blade))}` : ""}`,
          )
      : ["No completed sharpenings."],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Previous",
            custom_id: `profile:history:${Math.max(0, offset / 10 - 1)}`,
            disabled: offset === 0,
          },
          {
            type: 2,
            style: 2,
            label: "Next",
            custom_id: `profile:history:${offset / 10 + 1}`,
            disabled: offset + 10 >= profile.history.length,
          },
          { type: 2, style: 2, label: "My Profile", custom_id: "profile:view" },
        ],
      },
    ],
  );
}
export function teamModal(team?: Team) {
  const role = new RoleSelectMenuBuilder()
    .setCustomId("role")
    .setMinValues(0)
    .setMaxValues(1)
    .setRequired(false);
  if (team?.role_id) role.setDefaultRoles(team.role_id);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`teams:save:${team?.id ?? "new"}`)
      .setTitle(team ? "Edit Team" : "Add Team")
      .addLabelComponents(
        input("name", "Team name", team?.name ?? "", 80),
        new LabelBuilder()
          .setLabel("Discord role")
          .setRoleSelectMenuComponent(role),
        input(
          "logo",
          "Logo emoji",
          team?.logo_emoji_id
            ? `<:${team.logo_emoji_name}:${team.logo_emoji_id}>`
            : "",
          100,
          false,
        ),
      )
      .toJSON(),
  };
}
export function teamsMessage(teams: Team[]): Message {
  const rows: MessageRows = [
    {
      type: 1,
      components: [
        { type: 2, style: 1, label: "Add Team", custom_id: "teams:new" },
        {
          type: 2,
          style: 5,
          label: "Manage Teams",
          url: webUrl("/teams"),
        },
      ],
    },
  ];
  if (teams.length)
    rows.unshift({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: "teams:edit",
          placeholder: "Edit team",
          options: teams.slice(0, 25).map((t) => ({
            label: t.name,
            value: t.id,
            ...(t.logo_emoji_id
              ? {
                  emoji: {
                    id: t.logo_emoji_id,
                    name: t.logo_emoji_name ?? "team",
                  },
                }
              : {}),
          })),
        },
      ],
    });
  return richMessage(
    "Teams",
    teams.length
      ? teams.map(
          (t) =>
            `${t.logo_emoji_id ? `<:${t.logo_emoji_name}:${t.logo_emoji_id}> ` : ""}**${escapeMarkdown(t.name)}**${t.role_id ? ` · <@&${t.role_id}>` : ""}`,
        )
      : ["No teams configured."],
    rows,
  );
}
