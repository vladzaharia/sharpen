import {
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import {
  counted,
  HOLLOW_CHANGE_DETAIL,
  HOLLOW_CHANGE_RULE,
  passesPerBlade,
} from "./copy";
import { escapeMarkdown, richMessage, webUrl } from "./discord-layout";
import {
  componentEmoji,
  hollowRingEmoji,
  hollowWords,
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

// A team is shown by its logo, or the team emoji when it has none.
const teamEmoji = (team: Team) =>
  team.logo_emoji_id
    ? { id: team.logo_emoji_id, name: team.logo_emoji_name ?? "team" }
    : componentEmoji("team");
const teamText = (team?: Team | null) =>
  team?.logo_emoji_id
    ? `<:${team.logo_emoji_name}:${team.logo_emoji_id}>`
    : textEmoji("team");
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
        emoji: teamEmoji(t),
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
      .setTitle(profile.registered_at ? "Edit profile" : "Register")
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
        },
        {
          type: 2,
          style: 2,
          label: "History",
          custom_id: "profile:history:0",
        },
        {
          type: 2,
          style: 2,
          label: "View Sessions",
          custom_id: "sharpen:upcoming",
        },
        {
          type: 2,
          style: 2,
          label: "Open Profile",
          custom_id: "profile:activity",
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
          emoji: componentEmoji("dashboard"),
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
  const changeNext = Boolean(
    profile.preferred_hollow &&
      profile.current_hollow &&
      profile.preferred_hollow !== profile.current_hollow,
  );
  return richMessage(
    profile.person.name ? escapeMarkdown(profile.person.name) : "My profile",
    [
      ...(profile.person.number
        ? [
            `${teamText(team)} ${[
              profile.team_name && escapeMarkdown(profile.team_name),
              `#${profile.person.number}`,
            ]
              .filter(Boolean)
              .join(" ")}`,
          ]
        : []),
      `Hollow · ${hollow ? hollowWords(hollow) : "not set"}`,
      ...(changeNext
        ? [
            `${textEmoji("hollow_change")} Hollow change next time · ${HOLLOW_CHANGE_DETAIL}`,
          ]
        : []),
      ...upcoming.map(
        (r) =>
          `${textEmoji("reserved")} Reserved · ${escapeMarkdown(r.description)} · Starts <t:${r.starts_at}:f>${r.session_starts_at <= Date.now() / 1000 ? " · in progress" : ""}${r.hollow_change && !changeNext ? ` · ${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE}` : ""}`,
      ),
      counted(
        profile.used_hollows.reduce((n, h) => n + h.completed, 0),
        "sharpening",
      ),
      ...profile.history
        .slice(0, 5)
        .map(
          (h) =>
            `${escapeMarkdown(h.description)} · Sharpened <t:${Math.floor(h.created_at / 1000)}:d> · ${hollowWords(h.hollow_id)}`,
        ),
      ...(profile.used_hollows.length
        ? [
            `Used · ${profile.used_hollows.map((h) => hollowWords(h.hollow_id)).join(" · ")}`,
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
    `${textEmoji("history")} Sharpening history`,
    profile.history.length
      ? profile.history
          .slice(offset, offset + 10)
          .map(
            (h) =>
              `Sharpened <t:${Math.floor(h.created_at / 1000)}:f> · ${hollowWords(h.hollow_id)}\n${escapeMarkdown(h.description)}${h.passes_per_blade ? ` · ${passesPerBlade(Math.round(h.passes_per_blade))}` : ""}`,
          )
      : ["No sharpenings yet."],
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
  if (team?.role_ids[0]) role.setDefaultRoles(team.role_ids[0]);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`teams:save:${team?.id ?? "new"}`)
      .setTitle(team ? "Edit team" : "Add team")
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
        { type: 2, style: 1, label: "Add team", custom_id: "teams:new" },
        {
          type: 2,
          style: 5,
          label: "Manage teams",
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
            emoji: teamEmoji(t),
          })),
        },
      ],
    });
  return richMessage(
    `${textEmoji("team")} Teams`,
    teams.length
      ? teams.map(
          (t) =>
            `${teamText(t)} **${escapeMarkdown(t.name)}**${t.role_ids.map((role) => ` · <@&${role}>`).join("")}`,
        )
      : ["No teams yet."],
    rows,
  );
}
