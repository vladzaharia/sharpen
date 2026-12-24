import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import {
  counted,
  HOLLOW_CHANGE_DETAIL,
  HOLLOW_CHANGE_RULE,
  passesPerBlade,
} from "./copy";
import { dayLabel, gameDateTime, monthOf } from "./core/game-clock";
import type { ProfileSection } from "./core/module";
import { type Buttons, only, press, sentence, ticket } from "./discord/parts";
import {
  escapeMarkdown,
  escapeText,
  playerProfileLink,
  richMessage,
  webUrl,
} from "./discord-layout";
import {
  componentEmoji,
  hollowRingEmoji,
  hollowSize,
  hollowWords,
  jerseyEmoji,
  textEmoji,
} from "./emojis";
import {
  HOLLOW_CATALOG,
  hollowImage,
  hollowLabel,
  playerHollow,
} from "./hollows";
import type { Membership } from "./player/registration";
import type { Profile, Team } from "./profiles";
import type { Message, MessageRows } from "./protocol";
import { reservationArrival, WORK_GRACE_SECONDS } from "./session-state";
import { hollowMark } from "./sharpening/words";
import { myGamesId } from "./team/my-games";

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
  memberships: Membership[] = [],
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
        ...(!memberships.length || memberships.some((team) => !team.numeral)
          ? [input("number", "Jersey number", profile.person.number, 2)]
          : []),
        ...(memberships.length
          ? []
          : [
              new LabelBuilder()
                .setLabel("Team")
                .setStringSelectMenuComponent(team),
              input(
                "team_override",
                "Custom team",
                profile.person.team_override,
                80,
                false,
              ),
            ]),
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
  section: ProfileSection | null = null,
): Message {
  const team = profile.person.team_override ? null : profile.team;
  const hollow = playerHollow(profile);
  // A row holds five buttons; a module's buttons can make the card longer.
  const buttons: MessageRows[number]["components"] = [
    {
      type: 2,
      style: profile.registered_at ? 2 : 1,
      label: profile.registered_at ? "Edit profile" : "Register",
      custom_id: "profile:edit",
    },
    ...(section?.buttons ?? []),
    {
      type: 2,
      style: 2,
      label: "History",
      custom_id: "profile:history:0",
    },
    {
      type: 2,
      style: 2,
      label: "View sessions",
      custom_id: "sharpen:upcoming",
    },
    {
      type: 2,
      style: 2,
      label: "My profile",
      custom_id: "profile:activity",
    },
  ];
  const rows: MessageRows = [];
  for (let at = 0; at < buttons.length; at += 5)
    rows.push({ type: 1, components: buttons.slice(at, at + 5) });
  const open =
    continuation || !guildId ? undefined : playerProfileLink(guildId);
  if (open) rows.push({ type: 1, components: [open] });
  if (operator) {
    rows.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Manage rings",
          custom_id: "hollows:manage",
        },
        {
          type: 2,
          style: 2,
          label: "Statistics",
          custom_id: "sharpen:stats:overview",
        },
        {
          type: 2,
          style: 2,
          label: "Hollow requests",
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
          label: "Open dashboard",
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
          label: "Request a hollow",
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
          label: "Choose hollow",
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
            profile.team_name
              ? `${teamText(team)} ${escapeMarkdown(profile.team_name)} ${jerseyEmoji(profile.person.number)}`
              : `Number ${jerseyEmoji(profile.person.number)}`,
          ]
        : []),
      ...(section?.lines ?? []),
      `Hollow · ${hollow ? hollowWords(hollow) : "not set"}`,
      ...(changeNext
        ? [
            `${textEmoji("hollow_change")} Hollow change next time · ${HOLLOW_CHANGE_DETAIL}`,
          ]
        : []),
      ...upcoming.map(
        (r) =>
          `${escapeText(r.description)} · Starts <t:${reservationArrival(r.session_starts_at, r)}:f>${r.session_starts_at <= Date.now() / 1000 ? " · in progress" : ""}${r.hollow_change && !changeNext ? ` · ${textEmoji("hollow_change")} ${HOLLOW_CHANGE_RULE}` : ""}`,
      ),
      counted(
        profile.used_hollows.reduce((n, h) => n + h.completed, 0),
        "sharpening",
      ),
      ...profile.history
        .slice(0, 5)
        .map(
          (h) =>
            `${escapeText(h.description)} · Sharpened <t:${Math.floor(h.created_at / 1000)}:d> · ${hollowWords(h.hollow_id)}`,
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
/** Every pair he had done, ten a page. */
export function historyMessage(
  profile: Profile,
  page: number,
  zone: string,
  /** `dm`: the server a direct message speaks for. `team`: whether there is a Next to go to. */
  { dm, team }: { dm?: string; team?: boolean } = {},
): Message {
  const sessions = press(
    "sessions",
    dm ? `sharpen:dm:${dm}:-:sessions` : "sharpen:upcoming",
  );
  const turn = (to: number) =>
    dm ? `sharpen:dm:${dm}:${to}:history` : `profile:history:${to}`;
  const { history } = profile;
  if (!history.length)
    return only(
      sentence({
        say: "No sharpenings yet",
        buttons: [
          sessions,
          ...(team
            ? [press("next", myGamesId({ dm: !!dm, guildId: dm ?? "" }))]
            : []),
        ] as unknown as Buttons,
      }),
    );
  const at = Math.min(Math.max(0, page), Math.ceil(history.length / 10) - 1);
  const yearOf = (at: number) =>
    Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone).year;
  const thisYear = yearOf(Date.now());
  const oldest = history.at(-1)?.created_at ?? Date.now();
  const month = monthOf(gameDateTime(oldest / 1000, zone), true);
  return only(
    ticket({
      say: `Sharpened ${history.length === 1 ? "once" : `${history.length} times`} since ${month}${yearOf(oldest) === thisYear ? "" : ` ${yearOf(oldest)}`}`,
      facts: history.slice(at * 10, at * 10 + 10).map((one) => {
        const [week, ...date] = dayLabel(
          one.created_at / 1000,
          Date.now() / 1000,
          zone,
        ).split(" ");
        const year = yearOf(one.created_at);
        const passes = one.passes_per_blade
          ? `, ${passesPerBlade(Math.round(one.passes_per_blade))}`
          : "";
        return `${hollowMark(one.hollow_id)} **${week}, ${date.join(" ")}${year === thisYear ? "" : `, ${year}`}** ${hollowSize(one.hollow_id)}${passes}, ${escapeText(one.description)}`;
      }),
      buttons: [
        ...(at > 0 ? [press("newer", turn(at - 1))] : []),
        ...((at + 1) * 10 < history.length
          ? [press("older", turn(at + 1))]
          : []),
        sessions,
      ] as unknown as Buttons,
    }),
  );
}
