import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import { HOLLOW_CHANGE_DETAIL, passesPerBlade } from "./copy";
import { dayLabel } from "./core/game-clock";
import type { ProfileSection } from "./core/module";
import {
  type Buttons,
  fact,
  only,
  pick,
  press,
  row,
  sentence,
  text,
  ticket,
  view,
} from "./discord/parts";
import { escapeMarkdown, escapeText } from "./discord-layout";
import {
  componentEmoji,
  hollowRingEmoji,
  hollowSize,
  textEmoji,
} from "./emojis";
import { HOLLOW_CATALOG, hollowLabel, playerHollow } from "./hollows";
import type { Membership } from "./player/registration";
import type { Profile, Team } from "./profiles";
import type { Message } from "./protocol";
import { WORK_GRACE_SECONDS } from "./session-state";
import { hollowMark } from "./sharpening/words";
import { meId, myGamesId } from "./team/my-games";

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
  description?: string,
) => {
  const field = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(1)
    .setMaxLength(max)
    .setRequired(required);
  if (value) field.setValue(value);
  const labelled = new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(field);
  return description ? labelled.setDescription(description) : labelled;
};
export function registrationModal(
  profile: Profile,
  continuation = "",
  teams: Team[] = [],
  memberships: Membership[] = [],
  free: readonly string[] = [],
) {
  const hollow = new StringSelectMenuBuilder()
    .setCustomId("preferred_hollow")
    .setRequired(false)
    .setMinValues(0)
    .setMaxValues(1)
    .addOptions(
      ...HOLLOW_CATALOG.map((h) => ({
        label: h.label,
        value: h.id,
        emoji: hollowRingEmoji(h.id),
        default: playerHollow(profile) === h.id,
      })),
      { label: "I don't know", value: "none" },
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
  const number = profile.person.stored_number ?? profile.person.number;
  const others = free.filter((value) => value !== number);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`profile:register${continuation ? `:${continuation}` : ""}`)
      .setTitle(profile.registered_at ? "My profile" : "Register")
      .addLabelComponents(
        input(
          "name",
          "Name on the back",
          profile.person.name,
          // A longer name saved on the web must still open.
          Math.max(24, profile.person.name.length),
        ),
        ...(!memberships.length || memberships.some((team) => !team.numeral)
          ? [
              input(
                "number",
                "Jersey number",
                number,
                2,
                true,
                others.length
                  ? `Free: ${others.slice(0, 6).join(", ")} and others`
                  : undefined,
              ),
            ]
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
          .setDescription("Your sharpener sees it")
          .setStringSelectMenuComponent(hollow),
      )
      .toJSON(),
  };
}
/** "Name on the back", without the first names. */
const onTheBack = (name: string) => name.trim().split(/\s+/).at(-1) ?? "";
/** Controls of the card that stand in Next, Everything or Training, or on a button of its own. */
const ELSEWHERE =
  /^tm:(?:me|dm:\d+):-:(?:ranks|my-games|stats|leaders|train|phone-change)$/;
const ways = (profile: { guildId: string }, team: boolean): Buttons =>
  team
    ? [
        press("back", meId({ dm: false, ...profile }, "everything", "back")),
        press("next", meId({ dm: false, ...profile }, "-", "next")),
      ]
    : [press("sessions", "sharpen:upcoming")];

export function profileMessage(
  profile: Profile,
  continuation = "",
  guildId = "",
  operator = false,
  section: ProfileSection | null = null,
  done?: string,
): Message {
  const { number, name } = profile.person;
  const card = section?.card;
  const hollow = playerHollow(profile);
  const forTeam = profile.team_name
    ? ` for the ${escapeMarkdown(profile.team_name)}`
    : "";
  const say = number
    ? `You wear number ${number}${forTeam}`
    : forTeam
      ? `You play${forTeam}`
      : escapeMarkdown(name) || "My profile";
  const changeNext = Boolean(
    profile.preferred_hollow &&
      profile.current_hollow &&
      profile.preferred_hollow !== profile.current_hollow,
  );
  const note = [
    card?.plays && fact("positions", "Plays", card.plays),
    hollow &&
      `${hollowMark(hollow)} **Hollow:** ${hollowSize(hollow)}${changeNext ? `, ${HOLLOW_CHANGE_DETAIL.toLowerCase()} next time` : ""}`,
    ...(section?.lines ?? []),
  ]
    .filter(Boolean)
    .join("\n");
  const phone = [
    ...(card && card.phone !== undefined
      ? [
          fact(
            "phone",
            "Phone number",
            card.phone === null ? "not given" : escapeMarkdown(card.phone),
          ),
        ]
      : []),
    ...(card?.phoneLines ?? []),
  ].join("\n");
  const tel = section?.buttons.find(
    (button) =>
      "custom_id" in button && button.custom_id.endsWith(":phone-change"),
  );
  const buttons = [
    ...(continuation === "request"
      ? [press("askhollow", "hollows:request")]
      : []),
    ...(continuation.startsWith("reserve:")
      ? [
          press("reserve", `sharpen:reserve:${continuation.slice(8)}`, {
            label: "Choose hollow",
          }),
        ]
      : []),
    press(profile.registered_at ? "card" : "register", "profile:edit"),
    ...(tel && "custom_id" in tel ? [press("tel", tel.custom_id)] : []),
    ...(card?.leagueUrl ? [press("leaguecard", card.leagueUrl)] : []),
  ] as unknown as Buttons;
  const now = Date.now() / 1000;
  const more = [
    ...profile.reservations
      .filter(
        (r) =>
          !r.cancelled &&
          !r.completed_at &&
          r.starts_at + WORK_GRACE_SECONDS > now,
      )
      .slice(0, 5)
      .map((r) => ({
        label: r.description,
        value: `profile:reservation:${r.session_id}`,
        note: `Your reservation, ${hollowLabel(r.hollow_id)}`,
      })),
    ...(section?.buttons ?? []).flatMap((button) =>
      "custom_id" in button && !ELSEWHERE.test(button.custom_id)
        ? [
            {
              label: button.custom_id.endsWith(":phone-clear")
                ? "Delete my number"
                : ("label" in button && button.label) || "",
              value: button.custom_id,
            },
          ]
        : [],
    ),
    { label: "Sharpening history", value: "profile:history:0" },
    ...(card ? [{ label: "Other sessions", value: "sharpen:upcoming" }] : []),
    { label: "Open my profile", value: "profile:activity" },
    ...(operator
      ? [
          { label: "Manage rings", value: "hollows:manage" },
          { label: "Statistics", value: "sharpen:stats:overview" },
          { label: "Hollow requests", value: "hollows:requests" },
        ]
      : []),
  ];
  const body = [
    ...(phone ? [text(phone)] : []),
    row(buttons as Parameters<typeof row>[0]),
    pick("profile:else", "Something else", more),
  ];
  const shown = { done, ways: ways({ guildId }, !!card) };
  return card?.club && number
    ? view({
        ...shown,
        plate: {
          say,
          note,
          face: {
            face: "sweater",
            alt: `Your sweater, number ${number}`,
            data: { us: card.club, who: onTheBack(name), number },
          },
        },
        body,
      })
    : view({
        ...shown,
        body: [text(note ? `### ${say}\n${note}` : `### ${say}`), ...body],
      });
}

/** A number a teammate wears: theirs stays theirs, and the free ones are one press away. */
export function takenNumberMessage(
  wanted: string,
  holder: string,
  kept: string,
  free: readonly string[],
  guildId: string,
  team: boolean,
  continuation = "",
): Message {
  return view({
    body: [
      text(
        `${textEmoji("denied")} **Number ${wanted} is ${holder ? `${escapeMarkdown(holder)}'s` : "taken"}${kept ? `. You still wear ${kept}` : ""}**`,
      ),
      pick(
        continuation ? `profile:number:${continuation}` : "profile:number",
        "Pick a free number",
        free.slice(0, 25).map((value) => ({ label: value, value })),
      ),
      row([press("card", "profile:edit")]),
    ],
    ways: ways({ guildId }, team),
  });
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
  const month = new Intl.DateTimeFormat("en-US", {
    month: "long",
    timeZone: zone,
  }).format(oldest);
  return only(
    ticket({
      say: `Sharpened ${history.length === 1 ? "once" : `${history.length} times`} since ${month}${yearOf(oldest) === thisYear ? "" : ` ${yearOf(oldest)}`}`,
      facts: history.slice(at * 10, at * 10 + 10).map((one) => {
        const [week, ...date] = dayLabel(one.created_at / 1000, zone).split(
          " ",
        );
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
