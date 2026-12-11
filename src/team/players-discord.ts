import { accessAskTitle } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { runMutation } from "../core/ledger";
import { leagueRef } from "../core/links";
import type { Core } from "../core/module";
import { escapeMarkdown, richMessage } from "../discord-layout";
import { profileMessage } from "../discord-profiles";
import { privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { Profiles } from "../profiles";
import type { Message, MessageRows } from "../protocol";
import type { Settings } from "../settings";
import { raiseAlert } from "./alerts";
import type { TeamContext } from "./discord";
import { DM_ID, dmRows, refusalRows } from "./dm";
import { answerButtons } from "./dm-messages";
import { nextGame } from "./game-discord";
import {
  currentRoster,
  playerTarget,
  refreshPlayerSuggestions,
} from "./league/matching";
import {
  type ClaimOutcome,
  claimPlayer,
  dismissClaim,
  linkHolder,
} from "./players";
import {
  fromServerSubject,
  jersey,
  leagueButton,
  logo,
  noAccessTeams,
  openSuggestions,
  playerLines,
  rosterRow,
  teamOf,
} from "./players-card";
import { personOf } from "./positions";
import { quietTimes, seasonStarted } from "./posts";
import { positionsButton, positionsLine, teamProfileSection } from "./profile";
import { effectiveRank } from "./ranks";
import { quietAdjust } from "./timing";

type Sql = Pick<SqlStorage, "exec">;

/** Set when Is this you? goes to a member; a DM claim is honoured only for that member and that league player. */
export const askedKey = (target: string, discordId: string) =>
  `link-asked:${target}:${discordId}`;

/** Is this you? (design 12): sent once per person, with the first few suggestions that appear for them. */
export function isThisYouMessage(
  sql: Sql,
  guildId: string,
  targets: string | readonly string[],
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
  if (!rows.length) return null;
  // One section per suggestion, each with its own buttons.
  const sections = rows.map(({ row, id }, index) =>
    richMessage(
      index === 0
        ? `${textEmoji("link_suggested")} Is this you?`
        : "Or this player?",
      playerLines(sql, row),
      [
        {
          type: 1,
          components: [
            { type: 2, style: 1, label: "That's me", custom_id: id("claim") },
            { type: 2, style: 2, label: "Not me", custom_id: id("not-me") },
            ...leagueButton(row),
          ],
        },
      ] as MessageRows,
    ),
  );
  const [first, ..._rest] = sections as [Message, ...Message[]];
  return {
    ...first,
    components: sections.flatMap((section) => section.components ?? []),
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
      const message = isThisYouMessage(storage.sql, guildId, targets);
      const first = targets[0];
      if (!message || !first) continue;
      people++;
      for (const targetRef of targets)
        storage.kv.put(askedKey(targetRef, discordId), Date.now());
      enqueueNotice(storage, {
        id: `link:${first}:${discordId}`,
        userId: discordId,
        module: "team",
        message,
        at: dmAt(core),
      });
    }
  });
}

type Reply = { type: number; data: Message };

/** After That's Me: the team, the link and the positions, with the next game when there is one. */
function welcome(context: TeamContext, personId: string, target: string) {
  const sql = context.core.storage.sql;
  const row = rosterRow(sql, target);
  const team = row ? teamOf(sql, row.team_id) : undefined;
  const next = team ? nextGame(sql, team.id, context.actor) : undefined;
  const guildId = context.i.data?.custom_id?.split(":")[2] ?? "";
  const answer = next ? [answerButtons(guildId, next.game.id, undefined)] : [];
  return richMessage(
    "Linked",
    [
      ...(team ? [`${logo(team)} ${escapeMarkdown(team.name)}`] : []),
      `${textEmoji("link_linked")} Linked as ${jersey(row?.roster_number ?? "", row?.name ?? "")}`,
      positionsLine(sql, personId, row?.team_id ?? null),
      ...(next ? next.lines.slice(0, 1) : []),
    ],
    [
      {
        type: 1,
        components: [positionsButton(`tm:dm:${guildId}:-:ranks`)],
      },
      ...answer,
      ...dmRows(),
    ] as MessageRows,
  );
}

/** The card a server claim or Not Me leaves: the profile again, with the link line updated. */
function profileAgain(context: TeamContext, personId: string): Reply {
  const { core, i, actor, access } = context;
  return {
    type: 7,
    data: profileMessage(
      new Profiles(core.storage.sql).read(actor.id),
      "",
      i.guild_id,
      access.sharpener,
      teamProfileSection(core, personId, personId),
    ),
  };
}

function claim(context: TeamContext, target: string): Reply {
  const { core, i, actor, dm } = context;
  const sql = core.storage.sql;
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
    const lines = row
      ? [
          `${logo(teamOf(sql, row.team_id))} ${escapeMarkdown(row.league_team ?? "")} roster · ${jersey(row.roster_number, row.name)}`,
        ]
      : [];
    const withProfile = (rest: MessageRows) =>
      [
        ...(row && leagueButton(row).length
          ? [{ type: 1, components: leagueButton(row) }]
          : []),
        ...rest,
      ] as MessageRows;
    if (result === "taken" || result === "contested") {
      const title =
        result === "taken"
          ? "Linked to someone else"
          : "Someone else may match";
      // Nothing was linked or deleted for a contested player: a Captain or manager sorts it out.
      const body =
        result === "taken"
          ? lines
          : [...lines, "A Captain or manager will sort it out"];
      const rows = withProfile(refusalRows(dm));
      return {
        type: dm ? 7 : 4,
        data: dm
          ? richMessage(`${textEmoji("link_conflict")} ${title}`, body, rows)
          : privateReply(title, rows, body.join("\n")).data,
      } as Reply;
    }
    if (result === "claimed") {
      if (dm)
        return {
          type: 7,
          data: richMessage(
            `${textEmoji("link_suggested")} Waiting for a Captain`,
            lines,
            withProfile(dmRows()),
          ),
        };
      return profileAgain(context, personId);
    }
    if (dm) return { type: 7, data: welcome(context, personId, target) };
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
          data: richMessage(
            `${textEmoji("link_linked")} Already linked to you`,
            row ? [jersey(row.roster_number, row.name)] : [],
            dmRows(),
          ),
        };
      return profileAgain(context, personId);
    }
    dismissClaim(sql, personId, target, actor.id);
    if (dm) {
      const row = rosterRow(sql, target);
      return {
        type: 7,
        data: richMessage(
          `${textEmoji("link_unlinked")} Not linked`,
          row
            ? [
                `${logo(teamOf(sql, row.team_id))} ${escapeMarkdown(row.league_team ?? "")} roster · ${jersey(row.roster_number, row.name)}`,
              ]
            : [],
          [
            ...(row && leagueButton(row).length
              ? [{ type: 1, components: leagueButton(row) }]
              : []),
            ...dmRows(),
          ] as MessageRows,
        ),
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
  claim(context, dmTarget(context));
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
export const meClaim = (context: TeamContext) =>
  claim(context, meTarget(context));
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
      data: richMessage("No league players to choose", [], refusalRows(false)),
    };
  const rows = targets.flatMap((target) => {
    const row = rosterRow(sql, target);
    return row ? [{ target, row }] : [];
  });
  return {
    type: 7,
    data: richMessage(
      "Which one are you?",
      rows.map(
        ({ row }) =>
          `${logo(teamOf(sql, row.team_id))} ${escapeMarkdown(row.league_team ?? "")} roster · ${jersey(row.roster_number, row.name)}`,
      ),
      [
        {
          type: 1,
          components: [
            {
              type: 3,
              custom_id: "tm:me:-:claim",
              placeholder: "Pick yourself",
              options: rows.slice(0, 25).map(({ target, row }) => ({
                label: [
                  row.name,
                  row.roster_number ? `#${row.roster_number}` : "",
                  row.league_team ?? "",
                ]
                  .filter(Boolean)
                  .join(" · ")
                  .slice(0, 100),
                value: target,
              })),
            },
          ],
        },
        ...refusalRows(false),
      ] as MessageRows,
    ),
  };
}

const ASK_EVERY = 7 * 24 * 60 * 60 * 1000;

const OUTCOMES = {
  linked: { emoji: "link_linked", title: "Linked" },
  declined: { emoji: "link_unlinked", title: "Not linked" },
  passed: { emoji: "link_conflict", title: "Linked to someone else" },
} as const;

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
    const { emoji, title } = OUTCOMES[outcome];
    enqueueNotice(storage, {
      id: `claim-outcome:${target}:${discordId}:${outcome}:${at}`,
      userId: discordId,
      module: "team",
      at: dmAt(core),
      message: richMessage(
        `${textEmoji(emoji)} ${title}`,
        [
          `${logo(teamOf(sql, row.team_id))} ${escapeMarkdown(row.league_team ?? "")} roster · ${jersey(row.roster_number, row.name)}`,
        ],
        refusalRows(false),
      ),
    });
  }
}

/** Ask for Access (D17): each Captain and Alternate of the team hears once per 7 days per member. */
export function meAskAccess(context: TeamContext): Reply {
  const { core, actor } = context;
  const { storage } = core;
  const sql = storage.sql;
  const personId = personOf(sql, actor.id);
  const teamId = context.target.subject;
  const match = personId
    ? noAccessTeams(sql, personId).find((t) => t.team.id === teamId)
    : undefined;
  if (!personId || !match)
    throw new InputError("This control is no longer available.");
  const marker = `access-asked:${teamId}:${actor.id}`;
  const last = storage.kv.get<number>(marker);
  const done = () => ({
    type: 7,
    data: richMessage(
      `${textEmoji("link_suggested")} Access asked`,
      [`${logo(match.team)} ${escapeMarkdown(match.team.name)}`],
      refusalRows(false),
    ),
  });
  if (last !== undefined && Date.now() - last < ASK_EVERY) return done();
  const settings = storage.kv.get<Partial<Settings>>("settings") ?? {};
  const rankRoles = {
    captainRoleId: settings.captainRoleId ?? "",
    alternateRoleId: settings.alternateRoleId ?? "",
  };
  const leads = sql
    .exec<{ person_id: string; discord_id: string }>(
      "SELECT person_id, discord_id FROM profiles",
    )
    .toArray()
    .filter((p) => {
      const rank = effectiveRank(sql, rankRoles, p.person_id, teamId);
      return rank === "captain" || rank === "alternate";
    });
  const name =
    sql
      .exec<{ name: string }>("SELECT name FROM people WHERE id = ?", personId)
      .toArray()[0]?.name || actor.name;
  const position = positionsLine(sql, personId, teamId);
  const at = Date.now();
  storage.transactionSync(() => {
    storage.kv.put(marker, at);
    // One open alert per member per team: the key is the person, so a second ask changes nothing.
    raiseAlert(core, {
      kind: "access-request",
      teamId,
      key: personId,
      title: accessAskTitle(escapeMarkdown(name)),
      lines: [
        `${logo(match.team)} On the ${escapeMarkdown(match.team.name)} roster · ${jersey(match.row.roster_number, match.row.name)}`,
        position,
      ],
      mention: false,
      now: Math.floor(at / 1000),
    });
    for (const lead of leads)
      enqueueNotice(storage, {
        id: `access:${teamId}:${actor.id}:${lead.discord_id}:${at}`,
        userId: lead.discord_id,
        module: "team",
        at: dmAt(core),
        message: richMessage(
          `${textEmoji("link_suggested")} ${accessAskTitle(escapeMarkdown(name))}`,
          [
            `${logo(match.team)} On the ${escapeMarkdown(match.team.name)} roster · ${jersey(match.row.roster_number, match.row.name)}`,
            position,
          ],
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 5,
                  label: "Open in Discord",
                  url: `https://discord.com/users/${actor.id}`,
                },
              ],
            },
          ] as MessageRows,
        ),
      });
  });
  return done();
}
