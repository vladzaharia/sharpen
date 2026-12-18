import {
  ContainerBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} from "@discordjs/builders";
import {
  DUTY_NAMES,
  DUTY_ON_WORDS,
  POSITION_NAMES,
  SUB_AVAILABLE,
  SUB_BEFORE,
  SUB_REQUEST_WORDS,
  SUB_REQUESTS,
  subAudience,
  subUntil,
} from "../copy";
import { runMutation } from "../core/ledger";
import { subWindows } from "../core/sub-window";
import {
  COMPONENTS_V2,
  escapeMarkdown,
  keepOrder,
  messageRows,
} from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { componentEmoji, positionEmoji } from "../emojis";
import { InputError } from "../errors";
import { type Message, type MessageRows, noMentions } from "../protocol";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { DUTIES, type Duty, dutyOptIns, saveDutyOptIns } from "./duties";
import { standing } from "./game-discord";
import {
  playerPrefs,
  SUB_REQUEST_CHOICES,
  savePlayerPrefs,
  setSubWindow,
} from "./player-prefs";
import { POSITIONS } from "./positions";
import { quietTimes } from "./posts";

/**
 * The player's own choices that the Player app's Settings also offers: the duties they are in the rotation for on
 * each team, who may ask them to sub and the positions they sub at. Both surfaces call `saveDutyOptIns` and
 * `savePlayerPrefs`, and read `dutyOptIns` and `playerPrefs`.
 */

type Seat = NonNullable<ReturnType<typeof standing>>;

/** The id of one of these controls: `tm:me:<subject>:<action>` in a server, `tm:dm:<guildId>:<subject>:<action>` in a DM. */
const idOf = (context: TeamContext, subject: string, action: string) =>
  context.dm
    ? `tm:dm:${context.i.data?.custom_id?.split(":")[2] ?? ""}:${subject}:${action}`
    : `tm:me:${subject}:${action}`;

const nowSeconds = () => Math.floor(Date.now() / 1000);

const refuse = (context: TeamContext, title: string) =>
  privateReply(title, refusalRows(context.dm));

/** The player's own seat; null when they have no profile. */
const seatOf = (context: TeamContext): Seat | null =>
  standing(context, context.actor) ?? null;

/** The teams the player is on, by name. */
const teamsOf = (context: TeamContext, seat: Seat) =>
  context.core.storage.sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .filter((team) => seat.who.rank(team.id));

/** A message of one title, its lines and a block per select: text, then the select under it. */
function selects(
  title: string,
  lines: string[],
  blocks: { text?: string; select: StringSelectMenuBuilder }[],
  nav: MessageRows = [],
): Message {
  const container = new ContainerBuilder().setAccentColor(0x28a07c);
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent([`## ${title}`, ...lines].join("\n")),
  );
  for (const block of blocks) {
    if (block.text)
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(block.text),
      );
    const rows: MessageRows = keepOrder([
      { type: 1, components: [block.select.toJSON()] },
    ] as MessageRows);
    for (const row of messageRows(rows)) container.addActionRowComponents(row);
  }
  for (const row of messageRows(nav)) container.addActionRowComponents(row);
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}

/**
 * Teams in one message: Discord allows 40 components, and a page takes 2 for the message and title, 3 for each team
 * (name, row, select) and 3 for the page buttons.
 */
const TEAMS_PER_PAGE = 11;

/** The page buttons, `tm:me:<page>:duties`, counted from 0, when there is more than one page. */
function pageRows(context: TeamContext, page: number, pages: number) {
  if (pages < 2) return [];
  const go = (to: number, label: string, disabled: boolean) => ({
    type: 2 as const,
    style: 2 as const,
    label,
    custom_id: idOf(context, String(to), "duties"),
    disabled,
  });
  return [
    {
      type: 1 as const,
      components: [
        go(page - 1, "Previous", page === 0),
        go(page + 1, "Next", page === pages - 1),
      ],
    },
  ] as MessageRows;
}

/** One select per team on the page, each option a duty with its emoji, starting on the duties saved. */
function dutiesMessage(
  context: TeamContext,
  seat: Seat,
  title: string,
  page = 0,
): Message {
  const sql = context.core.storage.sql;
  const held = new Map(
    dutyOptIns(sql, seat.personId).map((row) => [row.teamId, row.duties]),
  );
  const teams = teamsOf(context, seat);
  const pages = Math.ceil(teams.length / TEAMS_PER_PAGE);
  const at = Math.min(Math.max(page, 0), Math.max(pages - 1, 0));
  return selects(
    title,
    [DUTY_ON_WORDS],
    teams.slice(at * TEAMS_PER_PAGE, (at + 1) * TEAMS_PER_PAGE).map((team) => ({
      text: `**${escapeMarkdown(team.name)}**`,
      select: new StringSelectMenuBuilder()
        .setCustomId(idOf(context, team.id, "duties-save"))
        .setPlaceholder("No duties")
        .setMinValues(0)
        .setMaxValues(DUTIES.length)
        .addOptions(
          DUTIES.map((duty) => ({
            label: DUTY_NAMES[duty],
            value: duty,
            emoji: componentEmoji(`duty_${duty}`),
            default: held.get(team.id)?.includes(duty) ?? false,
          })),
        ),
    })),
    pageRows(context, at, pages),
  );
}

/** `duties` opens the player's duty choices, one select per team; `<page>:duties` turns the page in place. */
function openDuties(context: TeamContext) {
  const seat = seatOf(context);
  if (!seat) return refuse(context, "Profile not found");
  if (!teamsOf(context, seat).length)
    return refuse(context, "Not on a team yet");
  const page = Number(context.target.subject);
  if (Number.isInteger(page) && context.i.message)
    return { type: 7, data: dutiesMessage(context, seat, "Duties", page) };
  return privateMessage(dutiesMessage(context, seat, "Duties"));
}

/** `<teamId>:duties-save`: replaces the duties the player is in the rotation for on that team; the message shows what was saved. */
function saveDuties(context: TeamContext) {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const seat = seatOf(context);
    if (!seat) return refuse(context, "Profile not found");
    if (!seat.who.rank(target.subject))
      return refuse(context, "Not on this team");
    const values = (i.data as { values?: string[] } | undefined)?.values ?? [];
    try {
      saveDutyOptIns(
        core.storage.sql,
        seat.personId,
        target.subject,
        values as Duty[],
        nowSeconds(),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return refuse(context, error.message.replace(/\.$/, ""));
    }
    return {
      type: 7,
      data: dutiesMessage(
        context,
        seat,
        "Duties saved",
        Math.floor(
          teamsOf(context, seat).findIndex((t) => t.id === target.subject) /
            TEAMS_PER_PAGE,
        ),
      ),
    };
  });
}

/** Who may ask, then the positions: each option says what it means, starting on what is saved. */
function subMessage(context: TeamContext, seat: Seat, title: string): Message {
  const now = nowSeconds();
  const prefs = playerPrefs(context.core.storage.sql, seat.personId, now);
  const zone = quietTimes(context.core)?.timeZone;
  const until = prefs.subAvailableUntil;
  const windows =
    prefs.subRequests !== "off" && zone
      ? [
          {
            text: `**${until ? subUntil(`<t:${until}:t>`) : SUB_AVAILABLE}**\n${subAudience(prefs.subRequests, !!until)}`,
            select: new StringSelectMenuBuilder()
              .setCustomId(
                idOf(context, String(prefs.subVersion ?? 0), "sub-until"),
              )
              .setPlaceholder(SUB_BEFORE)
              .addOptions(
                ...subWindows(now, zone, until).map((choice) => ({
                  label: `${SUB_BEFORE} ${choice.label}`,
                  value: String(choice.until),
                  default: choice.until === until,
                })),
                ...(until
                  ? [{ label: "Hide availability", value: "off" }]
                  : []),
              ),
          },
        ]
      : [];
  return selects(
    title,
    [],
    [
      {
        select: new StringSelectMenuBuilder()
          .setCustomId(idOf(context, "-", "sub-who"))
          .addOptions(
            SUB_REQUEST_CHOICES.map((choice) => ({
              label: SUB_REQUESTS[choice],
              value: choice,
              description: SUB_REQUEST_WORDS[choice],
              default: choice === prefs.subRequests,
            })),
          ),
      },
      {
        select: new StringSelectMenuBuilder()
          .setCustomId(idOf(context, "-", "sub-at"))
          .setPlaceholder("Any position")
          .setMinValues(0)
          .setMaxValues(POSITIONS.length)
          .addOptions(
            POSITIONS.map((position) => ({
              label: POSITION_NAMES[position],
              value: position,
              emoji: componentEmoji(positionEmoji(position)),
              default: prefs.subPositions.includes(position),
            })),
          ),
      },
      ...windows,
    ],
  );
}

/** `sub-prefs` opens who may ask the player to sub and the positions they sub at. */
function openSubPrefs(context: TeamContext) {
  const seat = seatOf(context);
  if (!seat) return refuse(context, "Profile not found");
  return privateMessage(subMessage(context, seat, "Sub requests"));
}

/** `sub-who` and `sub-at` save their select through `savePlayerPrefs` and show what is saved in place. */
const saveSub =
  (field: "subRequests" | "subPositions"): TeamHandler =>
  (context) => {
    const { core, i } = context;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const seat = seatOf(context);
      if (!seat) return refuse(context, "Profile not found");
      const values =
        (i.data as { values?: string[] } | undefined)?.values ?? [];
      try {
        savePlayerPrefs(
          core.storage.sql,
          seat.personId,
          field === "subRequests"
            ? { subRequests: values[0] as never }
            : {
                // The web keeps them in position order; so does this.
                subPositions: values.toSorted(
                  (a, b) =>
                    POSITIONS.indexOf(a as never) -
                    POSITIONS.indexOf(b as never),
                ),
              },
        );
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return refuse(context, error.message.replace(/\.$/, ""));
      }
      return { type: 7, data: subMessage(context, seat, "Sub requests saved") };
    });
  };

export const PREFS_HANDLERS: Partial<Record<string, TeamHandler>> = {
  duties: openDuties,
  "duties-save": saveDuties,
  "sub-prefs": openSubPrefs,
  "sub-who": saveSub("subRequests"),
  "sub-at": saveSub("subPositions"),
  "sub-until": (context) => {
    const { core, i, target } = context;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const seat = seatOf(context);
      if (!seat) return refuse(context, "Profile not found");
      const values =
        (i.data as { values?: string[] } | undefined)?.values ?? [];
      const value = values.length === 1 ? values[0] : undefined;
      try {
        setSubWindow(core.storage.sql, seat.personId, nowSeconds(), {
          until: value === "off" ? null : Number(value),
          expectedVersion: Number(target.subject),
        });
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return refuse(context, error.message.replace(/\.$/, ""));
      }
      return { type: 7, data: subMessage(context, seat, "Sub requests saved") };
    });
  },
};
