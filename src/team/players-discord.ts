import { sweaterName } from "../../packages/ui/src/sweater-name";
import { accessAsked, accessAskTitle, NOT_ME, THATS_ME } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { runMutation } from "../core/ledger";
import { leagueRef } from "../core/links";
import type { Core } from "../core/module";
import {
  type Buttons,
  name,
  pick,
  press,
  row,
  rowsOfFour,
  line as rule,
  sentence,
  text,
  view,
} from "../discord/parts";
import { refused } from "../discord/refusals";
import { nextView } from "../discord/views/next";
import { answerTo, four, idOf, weekday, what } from "../discord/views/private";
import { escapeMarkdown, webUrl } from "../discord-layout";
import { profileMessage } from "../discord-profiles";
import { privateMessage } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { namesOf } from "../people/facts";
import { teamClub } from "../pictures/club";
import { outgoing, PICTURE_FILE, type PictureClub } from "../pictures/spec";
import { Profiles } from "../profiles";
import type { Message, MessageRows } from "../protocol";
import { currentCa, raiseAlert } from "./alerts";
import type { CardGame } from "./card";
import type { TeamContext } from "./discord";
import { DM_ID, refusalRows } from "./dm";
import { dmId } from "./dm-messages";
import { nextGame } from "./game-discord";
import {
  currentRoster,
  playerTarget,
  refreshPlayerSuggestions,
} from "./league/matching";
import { WHICH_ASKED } from "./nudges";
import {
  type ClaimOutcome,
  claimPlayer,
  dismissClaim,
  leagueName,
  linkHolder,
} from "./players";
import {
  ASK_EVERY,
  accessMarker,
  fromServerSubject,
  jersey,
  leagueButton,
  logo,
  noAccessTeams,
  openSuggestions,
  rosterRow,
  teamOf,
} from "./players-card";
import { personOf } from "./positions";
import { quietTimes, seasonStarted } from "./posts";
import {
  NO_POSITIONS,
  positionsButton,
  positionsLine,
  teamProfileSection,
} from "./profile";
import { captainName } from "./ticket/know";
import { quietAdjust } from "./timing";

type Sql = Pick<SqlStorage, "exec">;

/** Set when Is this you? goes to a member; a DM claim is honoured only for that member and that league player. */
export const askedKey = (target: string, discordId: string) =>
  `link-asked:${target}:${discordId}`;

type Suggested = NonNullable<ReturnType<typeof rosterRow>>;
/** "Jane Doe, number 17", as markdown. */
const who = (row: Suggested) =>
  [name(row.name), row.roster_number && `number ${row.roster_number}`]
    .filter(Boolean)
    .join(", ");
const openSharpen = () => row([press("opensharpen", webUrl("/"))]);

/**
 * Is this you? (design 12): sent once per person, with the first few suggestions that appear for them.
 * `club` draws the first one's sweater beside their name.
 */
export function isThisYouMessage(
  sql: Sql,
  guildId: string,
  targets: string | readonly string[],
  club?: (teamId: string) => PictureClub | undefined,
): Message | null {
  const rows = (typeof targets === "string" ? [targets] : targets).flatMap(
    (target) => {
      const row = rosterRow(sql, target);
      const id = (action: string) => `tm:dm:${guildId}:${target}:${action}`;
      // A league player whose id does not fit the DM grammar gets no buttons it could not route.
      return row && DM_ID.test(id("not-me")) && id("not-me").length <= 100
        ? [{ row, id }]
        : [];
    },
  );
  // One part per suggestion, each with its own buttons.
  const parts = rows.map(({ row, id }, index) => {
    const note = `${who(row)}, on their roster in the ${leagueName(row.provider)}`;
    const buttons = [
      { type: 2, style: 3, label: THATS_ME, custom_id: id("claim") },
      { type: 2, style: 2, label: NOT_ME, custom_id: id("not-me") },
      ...leagueButton(row),
    ];
    return sentence({
      ...(index === 0 && { mark: "link_suggested" as const }),
      say:
        index === 0
          ? `${name(teamOf(sql, row.team_id)?.name ?? "Your team")}: is this you?`
          : "Or this player?",
      note,
      buttons: buttons as unknown as Buttons,
    });
  });
  const [first, ...rest] = parts;
  const top = rows[0]?.row;
  if (!first?.components || !top) return null;
  const [words, ...controls] = first.components;
  const us = top.roster_number ? club?.(top.team_id) : undefined;
  const face = us && {
    face: "sweater" as const,
    alt: numbered(top.roster_number ?? ""),
    data: { us, who: sweaterName(top.name), number: top.roster_number },
  };
  return {
    ...first,
    components: [
      face
        ? {
            type: 9,
            components: [words as { type: 10; content: string }],
            accessory: {
              type: 11,
              media: { url: `attachment://${PICTURE_FILE}` },
              description: face.alt,
            },
          }
        : (words as NonNullable<Message["components"]>[number]),
      ...controls,
      ...rest.flatMap((part) => [rule, ...(part.components ?? [])]),
    ] as NonNullable<Message["components"]>,
    ...(face && { pictures: [face] }),
  };
}

/** Most suggestions in one Is this you? message, and most people asked in one tick. */
const MAX_PER_MESSAGE = 3;
const MAX_PEOPLE_PER_TICK = 10;

/** When a DM may go: now, or the next end of quiet hours when teams are on (8.4), in epoch milliseconds. */
const dmAt = (core: Core) => {
  const now = Math.floor(Date.now() / 1000);
  const time = quietTimes(core);
  return (
    (time
      ? quietAdjust(
          now,
          undefined,
          time.timeZone,
          time.team.quietStart,
          time.team.quietEnd,
        )
      : now) * 1000
  );
};

/**
 * The tick's matching step: suggestions are refreshed from the current rosters, and a member with a Discord
 * account gets Is this you? once for the first suggestion that appears for them. One transaction.
 */
export function matchTick(core: Core) {
  const { storage } = core;
  const guildId = storage.kv.get<string>("guild-id");
  storage.transactionSync(() => {
    refreshPlayerSuggestions(storage.sql);
    // A marker of a league player off every current roster is done with.
    const current = new Set(
      currentRoster(storage.sql).map((row) =>
        playerTarget(row.provider, row.league_ref, row.player_ref),
      ),
    );
    for (const [key] of storage.kv.list({ prefix: "link-asked:" }))
      if (!current.has(key.slice("link-asked:".length).replace(/:[^:]*$/, "")))
        storage.kv.delete(key);
    if (!guildId) return;
    // The best suggestion first; a name that only resembles theirs, with no role, is not worth a DM.
    // Open suggestions, not only new ones: one found before its season started is asked once the season has.
    const ranked = storage.sql
      .exec<{
        subject_id: string;
        target_ref: string;
        confidence: number;
        evidence: string;
      }>(
        "SELECT subject_id, target_ref, confidence, evidence FROM link_suggestions WHERE kind = 'player-league' AND source != 'claim' AND dismissed_at IS NULL",
      )
      .toArray()
      .filter((row) => {
        const evidence = JSON.parse(row.evidence) as string[];
        return evidence.includes("name") || evidence.includes("role");
      })
      .sort((a, b) => b.confidence - a.confidence);
    // A person is asked once: anyone with a marker for any player was asked, answered or ignored.
    const askedBefore = new Set(
      [...storage.kv.list({ prefix: "link-asked:" })].map(
        ([key]) => key.split(":").at(-1) ?? "",
      ),
    );
    const byPerson = new Map<string, string[]>();
    for (const { subject_id, target_ref } of ranked)
      byPerson.set(subject_id, [
        ...(byPerson.get(subject_id) ?? []),
        target_ref,
      ]);
    let people = 0;
    for (const [personId, targetRefs] of byPerson) {
      if (people >= MAX_PEOPLE_PER_TICK) break;
      const discordId = storage.sql
        .exec<{ discord_id: string }>(
          "SELECT discord_id FROM profiles WHERE person_id = ?",
          personId,
        )
        .toArray()[0]?.discord_id;
      if (!discordId || askedBefore.has(discordId)) continue;
      // A team whose season has not started: nothing goes out for it yet.
      const targets = targetRefs
        .filter((targetRef) => {
          const row = rosterRow(storage.sql, targetRef);
          return (
            row &&
            seasonStarted(
              storage.sql,
              row.provider,
              row.league_ref,
              row.season_ref,
            )
          );
        })
        .slice(0, MAX_PER_MESSAGE);
      const message = isThisYouMessage(
        storage.sql,
        guildId,
        targets,
        (teamId) => teamClub(core, teamId),
      );
      const first = targets[0];
      if (!message || !first) continue;
      people++;
      for (const targetRef of targets)
        storage.kv.put(askedKey(targetRef, discordId), Date.now());
      enqueueNotice(storage, {
        id: `link:${first}:${discordId}`,
        userId: discordId,
        ring: "dm.linked",
        startsAt: null,
        module: "team",
        message,
        at: dmAt(core),
      });
    }
  });
}

type Reply = { type: number; data: Message };

const numbered = (number: string) => `Sweater number ${number}`;

/** The sweater the pressed message showed, when it is the one of this number: this answer carries no file. */
function sweaterShown(context: TeamContext, number: string | null | undefined) {
  if (!number) return;
  const parts = (context.i.message?.components ?? []) as unknown as {
    type: number;
    accessory?: { media?: { url?: string }; description?: string };
  }[];
  const shown = parts.find(
    (part) =>
      part.type === 9 && part.accessory?.description === numbered(number),
  )?.accessory;
  const url = shown?.media?.url;
  return url?.startsWith("https://")
    ? { type: 11 as const, media: { url }, description: numbered(number) }
    : undefined;
}

/** After That's me in a direct message: who they are now, and the next game to answer. */
function welcome(context: TeamContext, target: string) {
  const sql = context.core.storage.sql;
  const row = rosterRow(sql, target);
  const team = row ? teamOf(sql, row.team_id) : undefined;
  const next = team ? nextGame(sql, team.id) : undefined;
  const guildId = context.i.data?.custom_id?.split(":")[2] ?? "";
  const said = sentence({
    mark: "link_linked",
    say: `${name(team?.name ?? "Your team")}: you are ${row ? who(row) : "linked"}`,
    note: "Your goals and games come with you",
    more: [
      ...(next
        ? [
            rule,
            text(`### ${weekday(next)} ${what(next)}. In or out?`),
            ...rowsOfFour([
              {
                type: 1,
                components: (["in", "maybe", "out", "note"] as const).map(
                  (action) => press(action, dmId(guildId, next.id, action)),
                ),
              },
            ]),
          ]
        : []),
      {
        type: 1,
        components: [positionsButton(`tm:dm:${guildId}:-:ranks`)],
      },
    ] as NonNullable<Message["components"]>,
  });
  const accessory = sweaterShown(context, row?.roster_number);
  const [first, ...rest] = said.components ?? [];
  if (!accessory || first?.type !== 10) return said;
  return {
    ...said,
    components: [{ type: 9, components: [first], accessory }, ...rest],
  } as Message;
}

/** The card a server claim or Not Me leaves: the profile again, with the link line updated. */
function profileAgain(context: TeamContext, personId: string): Reply {
  const { core, i, actor, access } = context;
  return {
    type: 7,
    // This answer carries no file, so the sweater is left out.
    data: outgoing(
      profileMessage(
        new Profiles(core.storage.sql).read(actor.id),
        "",
        i.guild_id,
        access.sharpener,
        teamProfileSection(core, personId, personId),
      ),
      false,
    ),
  };
}

/** A pick from Which one are you? that linked: the view after it is drawn once the link is written. */
type Picked = { linkedAs: string };

function claim(context: TeamContext, target: string): Reply | Picked {
  const { core, i, actor, dm } = context;
  const sql = core.storage.sql;
  const picked = !dm && context.target.subject === "-";
  // A redelivered interaction replays its first reply and writes nothing more.
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const personId = personOf(sql, actor.id);
    if (!personId) throw new InputError("Profile not found.");
    const result = claimPlayer(
      sql,
      personId,
      target,
      actor,
      Math.floor(Date.now() / 1000),
    );
    const row = rosterRow(sql, target);
    const player = row ? who(row) : "this player";
    const captain = row && captainName(currentCa(core, row.team_id));
    const sortsIt = `${captain ? `${name(captain)} or a manager` : "A manager"} will sort it out`;
    const links = row ? leagueButton(row) : [];
    if (result === "taken" || result === "contested") {
      // Nothing was linked or deleted for a contested player: a Captain or manager sorts it out.
      const title =
        result === "taken"
          ? `Somebody else is already ${player}`
          : "Someone else may match";
      const note = result === "taken" ? sortsIt : `${player}\n${sortsIt}`;
      return {
        type: dm ? 7 : 4,
        data: dm
          ? sentence({
              mark: "link_conflict",
              say: title,
              note,
              more: [
                ...(links.length ? [{ type: 1, components: links }] : []),
                openSharpen(),
              ] as NonNullable<Message["components"]>,
            })
          : refused(
              title,
              [
                ...(links.length ? [{ type: 1, components: links }] : []),
                ...refusalRows(false),
              ] as MessageRows,
              note,
            ),
      } as Reply;
    }
    if (result === "claimed") {
      const asked = {
        mark: "link_suggested" as const,
        say: `A Captain is asked whether you are ${player}`,
        note: "Your answers count from now on. Your figures follow when they say yes",
      };
      if (dm)
        return {
          type: 7,
          data: sentence({
            ...asked,
            more: [
              ...(links.length ? [{ type: 1, components: links }] : []),
              openSharpen(),
            ] as NonNullable<Message["components"]>,
          }),
        };
      if (picked)
        return privateMessage(
          view({
            body: [
              text(`${textEmoji(asked.mark)} **${asked.say}**\n${asked.note}`),
            ],
            ways: four(context),
          }),
          i,
        ) as Reply;
      return profileAgain(context, personId);
    }
    if (dm) return { type: 7, data: welcome(context, target) };
    if (picked) return { linkedAs: player };
    return profileAgain(context, personId);
  });
}

function notMe(context: TeamContext, target: string): Reply {
  const { core, i, actor, dm } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const personId = personOf(sql, actor.id);
    if (!personId) throw new InputError("Profile not found.");
    // Not Me from the member the player is linked to changes nothing: say so.
    if (linkHolder(sql, target) === personId) {
      const row = rosterRow(sql, target);
      if (dm)
        return {
          type: 7,
          data: sentence({
            mark: "link_linked",
            say: "Already linked to you",
            note: row && who(row),
            more: [openSharpen()] as NonNullable<Message["components"]>,
          }),
        };
      return profileAgain(context, personId);
    }
    dismissClaim(sql, personId, target, actor.id);
    if (dm) {
      const row = rosterRow(sql, target);
      const links = row ? leagueButton(row) : [];
      return {
        type: 7,
        data: sentence({
          mark: "link_unlinked",
          say: "Not linked",
          note: row && who(row),
          more: [
            ...(links.length ? [{ type: 1, components: links }] : []),
            openSharpen(),
          ] as NonNullable<Message["components"]>,
        }),
      };
    }
    return profileAgain(context, personId);
  });
}

const dmTarget = (context: TeamContext) => {
  const target = context.target.subject;
  leagueRef("player-league", target);
  // A forwarded or guessed id: the clicker was never asked about this league player.
  if (
    context.core.storage.kv.get(askedKey(target, context.actor.id)) ===
    undefined
  )
    throw new InputError("This control is no longer available.");
  return target;
};
/** `tm:dm:<guild>:<provider:league:player>:claim` and `:not-me`, from Is this you?. */
export const dmClaim = (context: TeamContext) =>
  claim(context, dmTarget(context)) as Reply;
export const dmNotMe = (context: TeamContext) =>
  notMe(context, dmTarget(context));

/** The league player of a server control: the subject, or the value picked in Which one are you?. */
function meTarget(context: TeamContext) {
  const [picked] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  const target =
    context.target.subject === "-"
      ? (picked ?? "")
      : fromServerSubject(context.target.subject);
  leagueRef("player-league", target);
  return target;
}
/** Which one are you? without a pick of a player. */
const NONE = "none";

export function meClaim(context: TeamContext) {
  const [value] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  if (value === NONE) return noneOfThem(context);
  const reply = claim(context, meTarget(context));
  return "linkedAs" in reply
    ? answerTo(
        context,
        nextView(context, { done: `You are ${reply.linkedAs}` }),
      )
    : reply;
}

/** I'm not on this list: every open suggestion of theirs is dismissed, so nothing asks again. */
function noneOfThem(context: TeamContext) {
  const { core, i, actor } = context;
  const sql = core.storage.sql;
  runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const personId = personOf(sql, actor.id);
    if (!personId) throw new InputError("Profile not found.");
    for (const target of openSuggestions(sql, personId))
      dismissClaim(sql, personId, target, actor.id);
    return {};
  });
  return answerTo(context, nextView(context, { done: "Not on the list" }));
}

/** Which one are you?: this person's open suggestions and nobody else, never the roster. */
function whichOne(
  context: TeamContext,
  targets: readonly string[],
  day?: string,
): Message {
  const sql = context.core.storage.sql;
  const rows = targets.flatMap((target) => {
    const row = rosterRow(sql, target);
    return row ? [{ target, row }] : [];
  });
  const teams = new Set(rows.map(({ row }) => row.team_id)).size;
  return view({
    body: [
      text(`### ${day ? `You are in for ${day}. ` : ""}Which one are you?`),
      pick(idOf(context, "claim"), "Pick your name", [
        ...rows.slice(0, 24).map(({ target, row }) => ({
          label: row.name,
          value: target,
          note: [
            row.roster_number && `Number ${row.roster_number}`,
            teams > 1 && row.league_team,
          ]
            .filter(Boolean)
            .join(", "),
        })),
        { label: "I’m not on this list", value: NONE },
      ]),
    ],
  });
}

const LOOK_AGAIN_MS = 24 * 60 * 60_000;

/**
 * Which one are you?, asked once after an In: of somebody with no league name who has open suggestions on
 * the game's team. The answer is saved before this is called.
 */
export function whichAfterIn(
  context: TeamContext,
  game: { team_id: string; starts_at: number; time_zone: string },
): Message | null {
  const { core, actor } = context;
  const { storage } = core;
  const sql = storage.sql;
  return storage.transactionSync(() => {
    const personId = personOf(sql, actor.id);
    if (!personId) return null;
    const marker = WHICH_ASKED + personId;
    const looked = storage.kv.get<{ asked: boolean; at: number }>(marker);
    if (looked && (looked.asked || Date.now() - looked.at < LOOK_AGAIN_MS))
      return null;
    // Linked already, or waiting for a Captain about one they picked.
    const known = sql
      .exec(
        "SELECT 1 FROM player_league_links WHERE person_id = ? UNION ALL SELECT 1 FROM link_suggestions WHERE kind = 'player-league' AND subject_id = ? AND source = 'claim' AND dismissed_at IS NULL",
        personId,
        personId,
      )
      .toArray().length;
    if (known) return null;
    // Somebody who has just arrived is matched now, not at the next tick. It reads the whole server, so
    // whoever nobody was found for is looked at again a day later at the earliest.
    refreshPlayerSuggestions(sql);
    const targets = openSuggestions(sql, personId).filter(
      (target) => rosterRow(sql, target)?.team_id === game.team_id,
    );
    storage.kv.put(marker, { asked: targets.length > 0, at: Date.now() });
    if (!targets.length) return null;
    return whichOne(context, targets, weekday(game as CardGame));
  });
}

export const meNotMe = (context: TeamContext) =>
  notMe(context, meTarget(context));

/** Is This Me?: Which one are you?, a pick among the member's open suggestions, in place. */
export function meLink(context: TeamContext): Reply {
  const sql = context.core.storage.sql;
  const personId = personOf(sql, context.actor.id);
  const targets = personId ? openSuggestions(sql, personId) : [];
  if (!targets.length)
    return {
      type: 7,
      data: sentence({
        say: "The league lists nobody who could be you",
        buttons: [press("next", "tm:me:-:next")],
      }),
    };
  return { type: 7, data: whichOne(context, targets) };
}

/** What was decided, about "Moreau, number 8" on the league's roster. */
const OUTCOMES: Record<ClaimOutcome["outcome"], (who: string) => string> = {
  linked: (who) => `you are ${who}`,
  declined: (who) => `you are not ${who}`,
  passed: (who) => `${who} is somebody else`,
};

/** Tells each claimant what a Captain, an Alternate or a manager decided about their That's Me (6.2). */
export function queueClaimOutcomes(core: Core, outcomes: ClaimOutcome[]) {
  const { storage } = core;
  const sql = storage.sql;
  const at = Date.now();
  for (const { personId, target, outcome } of outcomes) {
    const discordId = sql
      .exec<{ discord_id: string }>(
        "SELECT discord_id FROM profiles WHERE person_id = ?",
        personId,
      )
      .toArray()[0]?.discord_id;
    const row = rosterRow(sql, target);
    if (!discordId || !row) continue;
    const team = teamOf(sql, row.team_id);
    enqueueNotice(storage, {
      id: `claim-outcome:${target}:${discordId}:${outcome}:${at}`,
      userId: discordId,
      ring: "dm.linked",
      startsAt: null,
      module: "team",
      at: dmAt(core),
      message: sentence({
        say: `${escapeMarkdown(team?.name ?? row.league_team ?? "")}: ${OUTCOMES[
          outcome
        ](
          `${escapeMarkdown(row.name)}${row.roster_number ? `, number ${escapeMarkdown(`${row.roster_number}`)}` : ""}`,
        )}`,
        buttons: [
          press(
            "next",
            `tm:dm:${core.storage.kv.get<string>("guild-id")}:-:next`,
          ),
        ],
      }),
    });
  }
}

/**
 * Ask for Access (D17): each Captain and Alternate of the team hears once per 7 days per member.
 * Discord and the Player app both call it; `asked` is false when the member already asked this week.
 */
export function askAccess(
  core: Core,
  personId: string,
  actor: { id: string; name: string; roles?: readonly string[] },
  teamId: string,
) {
  const { storage } = core;
  const sql = storage.sql;
  const match = noAccessTeams(sql, personId, actor.roles).find(
    (t) => t.team.id === teamId,
  );
  if (!match) throw new InputError("This control is no longer available.");
  const marker = accessMarker(teamId, actor.id);
  const last = storage.kv.get<number>(marker);
  if (last !== undefined && Date.now() - last < ASK_EVERY)
    return { team: match.team, asked: false };
  const name = namesOf(sql, [personId]).get(personId) ?? actor.name;
  const position = positionsLine(sql, personId, teamId);
  const at = Date.now();
  storage.transactionSync(() => {
    storage.kv.put(marker, at);
    // One open alert per member per team: the key is the person, so a second ask changes nothing.
    raiseAlert(core, {
      kind: "access-request",
      teamId,
      key: personId,
      about: [personId],
      title: accessAskTitle(escapeMarkdown(name)),
      lines: [
        `${logo(match.team)} On the ${escapeMarkdown(match.team.name)} roster`,
        jersey(match.row.roster_number, match.row.name),
        // The number is a sign beside the name: here it is in words too.
        position === NO_POSITIONS
          ? match.row.roster_number
            ? `Number ${escapeMarkdown(match.row.roster_number)}, no position yet`
            : "No position yet"
          : position,
      ],
      mention: false,
      now: Math.floor(at / 1000),
    });
  });
  return { team: match.team, asked: true };
}

export function meAskAccess(context: TeamContext): Reply {
  const { core, actor } = context;
  const personId = personOf(core.storage.sql, actor.id);
  if (!personId) throw new InputError("This control is no longer available.");
  const { team } = askAccess(core, personId, actor, context.target.subject);
  return {
    type: 7,
    data: sentence({
      say: accessAsked(escapeMarkdown(team.name)),
      buttons: [press("next", "tm:me:-:next")],
    }),
  };
}
