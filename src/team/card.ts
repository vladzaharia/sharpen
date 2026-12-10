import { counted, POSITION_NAMES, RANK_WORDS } from "../copy";
import type { Core } from "../core/module";
import {
  escapeMarkdown,
  type MessageImage,
  richMessage,
  webUrl,
} from "../discord-layout";
import { lineEmoji, pairEmoji, positionEmoji, textEmoji } from "../emojis";
import type { Message, MessageRows } from "../protocol";
import {
  type AnswerRow,
  answerCounts,
  answersFor,
  isLate,
  leavesEarly,
  noReply,
} from "./availability";
import { IMAGE_EXTENSION, type ImageMime } from "./league/images";
import { buildLineup, type LineupPlayer } from "./lineup";
import { POSITIONS, type Position, readRanking } from "./positions";
import { effectiveRank } from "./ranks";
import {
  openSlots,
  type Roster,
  readRoster,
  slotKind,
  slotLine,
  slotOrder,
  slotPosition,
} from "./roster";
import { gameSettings } from "./settings";

const GREEN = 0x28a07c;
const AMBER = 0xdb8e3c;
const GREY = 0x747f8d;

/** The columns of a game and its team that a card or its private replies read. */
export type CardGame = {
  id: string;
  team_id: string;
  starts_at: number;
  ends_at: number;
  status: string;
  kind: string;
  opponent: string;
  rink: string;
  home: number | null;
  jersey: string | null;
  team_name: string;
  logo_emoji_id: string | null;
  logo_emoji_name: string | null;
  /** The league ids the opponent's stored logo is found by (`games.*`). */
  provider?: string | null;
  league_ref?: string | null;
  season_ref?: string | null;
  opponent_ref?: string | null;
  /** Set when the game moved: where it was, and when it was moved. */
  previous_starts_at?: number | null;
  moved_at?: number | null;
};

/** How long a card shows where the game was before it moved. */
export const MOVED_SECONDS = 48 * 3600;

/** The path of the opponent's logo in the image store, once it is stored; null otherwise (the card never fetches). */
export function opponentLogoPath(
  core: Core,
  game: Pick<
    CardGame,
    "provider" | "league_ref" | "season_ref" | "opponent_ref"
  >,
): string | null {
  if (!game.provider || !game.opponent_ref) return null;
  const row = core.storage.sql
    .exec<{ logo_hash: string | null }>(
      "SELECT logo_hash FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
      game.provider,
      game.league_ref ?? "",
      game.season_ref ?? "",
      game.opponent_ref,
    )
    .toArray()[0];
  if (!row?.logo_hash) return null;
  const mime = core.storage.kv.get<string>(`league-logo-mime:${row.logo_hash}`);
  const extension = mime ? IMAGE_EXTENSION[mime as ImageMime] : undefined;
  if (!extension) return null;
  return `/league-logos/${game.provider}/${row.logo_hash}.${extension}`;
}

/** The opponent's logo as a card image; nothing until it is stored. */
function opponentImage(core: Core, game: CardGame): MessageImage[] {
  const path = opponentLogoPath(core, game);
  return path ? [{ url: webUrl(path, ""), description: game.opponent }] : [];
}

export const GAME_SQL =
  "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id";

export const teamLogo = (
  game: Pick<CardGame, "logo_emoji_id" | "logo_emoji_name">,
) =>
  game.logo_emoji_id
    ? `<:${game.logo_emoji_name ?? "team"}:${game.logo_emoji_id}>`
    : textEmoji("team");

const KIND_WORD: Record<string, string> = {
  game: "game",
  playoff: "playoff game",
  scrimmage: "scrimmage",
  practice: "practice",
};
/** "Blue Team vs Wolves"; without an opponent, "Blue Team practice". */
export const gameName = (game: CardGame) =>
  game.opponent
    ? `${escapeMarkdown(game.team_name)} vs ${escapeMarkdown(game.opponent)}`
    : `${escapeMarkdown(game.team_name)} ${KIND_WORD[game.kind] ?? "game"}`;

/** The opponent half of a game's name, for a button ("Out vs Pucks"). */
export const versus = (game: CardGame) =>
  game.opponent ? `vs ${game.opponent}` : (KIND_WORD[game.kind] ?? "game");

const PLURAL: Record<Position, string> = {
  C: "Centers",
  W: "Wings",
  D: "Defense",
  G: "Goalies",
};

export type Person = { name: string; number: string };
export function people(sql: SqlStorage): Map<string, Person> {
  return new Map(
    sql
      .exec<{
        id: string;
        name: string;
        number: string;
        member_name: string | null;
      }>(
        `SELECT people.id, people.name, people.number, members.name AS member_name
         FROM people LEFT JOIN profiles ON profiles.person_id = people.id LEFT JOIN members ON members.id = profiles.discord_id
         WHERE people.merged_into IS NULL`,
      )
      .toArray()
      .map((row) => [
        row.id,
        { name: row.name || row.member_name || "Player", number: row.number },
      ]),
  );
}

/** The people on a team through a role or the roster: the audience of No reply. */
export function teamMemberIds(
  sql: Pick<SqlStorage, "exec">,
  teamId: string,
): string[] {
  const roleIds = new Set(
    sql
      .exec<{ role_id: string }>(
        "SELECT role_id FROM team_roles WHERE team_id = ?",
        teamId,
      )
      .toArray()
      .map((row) => row.role_id),
  );
  const ids = new Set<string>();
  for (const row of sql
    .exec<{ person_id: string; roles: string }>(
      "SELECT person_id, roles FROM profiles",
    )
    .toArray())
    if ((JSON.parse(row.roles) as string[]).some((id) => roleIds.has(id)))
      ids.add(row.person_id);
  for (const row of sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM team_players WHERE team_id = ?",
      teamId,
    )
    .toArray())
    ids.add(row.person_id);
  return [...ids];
}

type RankRoles = { captainRoleId: string; alternateRoleId: string };
export const rankRoles = (core: Core): RankRoles => {
  const stored = core.storage.kv.get<Partial<RankRoles>>("settings");
  return {
    captainRoleId: stored?.captainRoleId ?? "",
    alternateRoleId: stored?.alternateRoleId ?? "",
  };
};

/** Names in a lineup row are cut here so a row fits a phone. */
export const NAME_ROW = 20;
export const rowName = (name: string) =>
  escapeMarkdown(
    name.length > NAME_ROW ? `${name.slice(0, NAME_ROW - 1)}…` : name,
  );

/** A person as the lineup and the answers name them: jersey number, name, and C or A beside a Captain or Alternate. */
export function markPerson(core: Core, teamId: string) {
  const sql = core.storage.sql;
  const named = people(sql);
  const roles = rankRoles(core);
  return (personId: string) => {
    const person = named.get(personId);
    const rank = effectiveRank(sql, roles, personId, teamId);
    return [
      person?.number
        ? `${person.number} ${rowName(person.name)}`
        : rowName(person?.name ?? "Player"),
      rank === "captain"
        ? textEmoji("rank_c")
        : rank === "alternate"
          ? textEmoji("rank_a")
          : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
}

/** The lineup state of the people In: the suffix of the In line and the card's accent. */
export function lineupState(
  core: Core,
  game: CardGame,
  inIds: AnswerRow[],
): { text: string; tone: "full" | "short" } {
  const sql = core.storage.sql;
  const settings = gameSettings(sql, game.team_id);
  if (inIds.length < settings.min_dressed)
    return {
      text: `${textEmoji("warning")} Need ${settings.min_dressed} to play`,
      tone: "short",
    };
  // A lineup that exists says its own truth: a slot nobody fills is an open spot, whatever the answers would build.
  const openSpots = openSlots(readRoster(sql, game.id)?.slots ?? []).length;
  if (openSpots)
    return {
      text: `${textEmoji("roster_short")} ${counted(openSpots, "open spot")}`,
      tone: "short",
    };
  const players: LineupPlayer[] = inIds.map((row) => {
    const saved = readRanking(sql, row.person_id)?.ranking;
    return {
      personId: row.person_id,
      // No ranking saved: unranked, which the lineup treats as a weak fit rather than a No.
      ranks: saved
        ? Object.fromEntries(
            POSITIONS.map((p) => [
              p,
              (saved[p] as 1 | 2 | 3 | 4 | null) ?? null,
            ]),
          )
        : {},
      answeredAt: row.first_set_at,
      debt: 0,
    };
  });
  const result = buildLineup({
    gameId: game.id,
    players,
    template: {
      lines: settings.max_lines as 1 | 2 | 3 | 4,
      pairs: settings.max_pairs as 2 | 3,
      goalies: settings.goalies,
    },
    locked: [],
  });
  if (!result.short.length)
    return { text: `${textEmoji("roster_full")} Full lineup`, tone: "full" };
  const parts = POSITIONS.flatMap((p) => {
    const n = result.short.filter((s) => s === p).length;
    return n ? [`${n} ${n === 1 ? POSITION_NAMES[p] : PLURAL[p]}`] : [];
  });
  return {
    text: `${textEmoji("roster_short")} Short ${parts.join(", ")}`,
    tone: "short",
  };
}

type Shown = { slot: string; personId: string | null; rankUsed: number | null };

/** A published lineup as the rows `lineupLines` takes: the filled slots, then the ones nobody filled. */
export const publishedShown = (
  roster: Pick<Roster, "publishedSlots" | "publishedOpen">,
): Shown[] => [
  ...(roster.publishedSlots ?? []),
  ...roster.publishedOpen.map((slot) => ({
    slot,
    personId: null,
    rankUsed: null,
  })),
];

/**
 * A lineup as it stands on the ice, one short row each so a phone does not wrap: a heading per line, pair and
 * goalie (wing, center, wing; left, right), a player under it, then the spares. `choices` marks a player placed
 * below their first choice (the Lineup tab).
 */
export function lineupLines(
  slots: Shown[],
  mark: (personId: string) => string,
  choices = false,
): string[] {
  const groups = new Map<string, Shown[]>();
  for (const s of [...slots].sort((a, b) => slotOrder(a.slot, b.slot))) {
    const kind = slotKind(s.slot);
    if (!s.personId && !["line", "pair", "goal"].includes(kind)) continue;
    const key = ["line", "pair", "goal"].includes(kind)
      ? `${kind}:${slotLine(s.slot)}`
      : kind;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const who = (s: Shown) => {
    const position = slotPosition(s.slot);
    const icon =
      position === "X" ? "" : `${textEmoji(positionEmoji(position))} `;
    if (!s.personId) return `${icon}Open`;
    const below =
      choices && position !== "X" && s.rankUsed && s.rankUsed > 1
        ? ` ${textEmoji(positionEmoji(position, true))} ${RANK_WORDS[s.rankUsed - 1]} choice`
        : "";
    return `${icon}${mark(s.personId)}${below}`;
  };
  return [...groups].flatMap(([key, group]) => {
    const [kind, number] = key.split(":");
    const n = Number(number);
    const heading = (() => {
      switch (kind) {
        case "line":
          return `${textEmoji(lineEmoji(n))} Line ${n}`;
        case "pair":
          return `${textEmoji(pairEmoji(n))} D pair ${n}`;
        case "goal":
          return n === 1
            ? `${textEmoji("goalie_start")} Goalie`
            : `${textEmoji("pos_g")} Backup goalie`;
        case "spare":
          return `${textEmoji("roster_spare")} Spare`;
        case "unplaced":
          return `${textEmoji("lineup_draft")} Not placed`;
        default:
          return `${textEmoji("roster_scratch")} Not playing`;
      }
    })();
    return [heading, ...group.map(who)];
  });
}

/** Out and No reply on one line, each only when someone is in it. */
const tally = (out: number, silent: number) => {
  const parts = [
    out ? `**${textEmoji("answer_out")} Out ${out}**` : "",
    silent ? `**${textEmoji("answer_none")} No reply ${silent}**` : "",
  ].filter(Boolean);
  return parts.length ? [parts.join(" · ")] : [];
};

/** The published row a player stands in (their line, pair or goalie row), formatted as on the card; null for a spare or nobody. */
export function lineupRowFor(
  core: Core,
  game: Pick<CardGame, "id" | "team_id">,
  slot: string | undefined,
): string | null {
  if (!slot || !["line", "pair", "goal"].includes(slotKind(slot))) return null;
  const roster = readRoster(core.storage.sql, game.id);
  if (!roster?.publishedSlots) return null;
  const mine = publishedShown(roster).filter(
    (s) =>
      slotKind(s.slot) === slotKind(slot) &&
      slotLine(s.slot) === slotLine(slot),
  );
  return lineupLines(mine, markPerson(core, game.team_id)).join("\n") || null;
}

const answerButton = (
  gameId: string,
  action: "in" | "maybe" | "out" | "note",
  label: string,
  style = 2,
) =>
  ({
    type: 2,
    style,
    label,
    custom_id: `tm:game:${gameId}:${action}`,
  }) as const;

/** In, Maybe, Out and Note in their fixed order; In alone is green. */
export const answerRow = (gameId: string): MessageRows[number] => ({
  type: 1,
  components: [
    answerButton(gameId, "in", "In", 3),
    answerButton(gameId, "maybe", "Maybe"),
    answerButton(gameId, "out", "Out"),
    answerButton(gameId, "note", "Note"),
  ],
});

export const positionsRow = (): MessageRows[number] => ({
  type: 1,
  components: [
    { type: 2, style: 2, label: "Positions", custom_id: "tm:me:-:ranks" },
  ],
});

export const myGamesRow = (): MessageRows[number] => ({
  type: 1,
  components: [
    { type: 2, style: 2, label: "My games", custom_id: "tm:me:-:my-games" },
  ],
});

export const profileRow = (): MessageRows[number] => ({
  type: 1,
  components: [
    { type: 2, style: 2, label: "Open profile", custom_id: "profile:activity" },
  ],
});

/** Positions and Open Profile share one row. */
const toolsRow = (): MessageRows[number] => ({
  type: 1,
  components: [...positionsRow().components, ...profileRow().components],
});

/** Where and in what: the rink, home or away, and the jerseys, only for what is known. */
function detailLine(game: CardGame): string | null {
  const parts = [
    game.rink ? `${textEmoji("rink")} ${escapeMarkdown(game.rink)}` : "",
    game.home === 1
      ? `${textEmoji("game_home")} Home`
      : game.home === 0
        ? `${textEmoji("game_away")} Away`
        : "",
    game.jersey === "dark"
      ? `${textEmoji("jersey_dark")} Dark jerseys`
      : game.jersey === "light"
        ? `${textEmoji("jersey_light")} Light jerseys`
        : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** The word for a game the league or a person called off. */
export const calledOffWord = (game: Pick<CardGame, "status">) =>
  game.status === "postponed" ? "Postponed" : "Cancelled";

/** The status of a called-off game: Cancelled carries its emoji, Postponed has none of its own. */
export const calledOffStatus = (game: Pick<CardGame, "status">) =>
  game.status === "postponed"
    ? "Postponed"
    : `${textEmoji("game_cancelled")} Cancelled`;

/** The card of a game that was called off: no answers, only the player's own games (design 8.5). */
export function calledOffCard(game: CardGame): Message {
  return richMessage(
    `${teamLogo(game)} ${gameName(game)}`,
    [`${calledOffStatus(game)} · <t:${game.starts_at}:F>`],
    [myGamesRow()],
    [],
    GREY,
  );
}

/** The Who's in card (design 8.5), open before the game and without answer buttons once it starts. */
export function cardMessage(core: Core, game: CardGame, now: number): Message {
  const sql = core.storage.sql;
  const settings = gameSettings(sql, game.team_id);
  const answers = answersFor(sql, game.id);
  const open = now < game.starts_at;
  const mark = markPerson(core, game.team_id);
  const entry = (row: AnswerRow) => {
    return [
      mark(row.person_id),
      isLate(row.timing) ? `${textEmoji("answer_late")} late` : "",
      leavesEarly(row.timing)
        ? `${textEmoji("answer_early")} leaves early`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const ins = answers.filter((row) => row.status === "in");
  const maybes = answers.filter((row) => row.status === "maybe");
  const counts = answerCounts(sql, game.id);
  const silent = noReply(sql, game.id, teamMemberIds(sql, game.team_id)).length;

  const lines = [
    `${textEmoji("game")} Game <t:${game.starts_at}:F> · <t:${game.starts_at}:R>`,
  ];
  if (
    game.previous_starts_at &&
    game.moved_at &&
    now - game.moved_at < MOVED_SECONDS
  )
    lines.push(
      `${textEmoji("game_moved")} Moved from <t:${game.previous_starts_at}:f>`,
    );
  const detail = detailLine(game);
  if (detail) lines.push(detail);
  let color = open ? GREEN : GREY;
  const roster = readRoster(sql, game.id);
  if (roster?.state === "published") {
    // The Lineup phase (8.5): the lineup as published; staged edits show after Update Lineup.
    lines.push(
      `**${textEmoji("lineup_published")} ${roster.publishes > 1 ? "Lineup changed" : "Lineup"}**`,
      ...lineupLines(publishedShown(roster), mark),
      ...(roster.publishedOpen.length
        ? [
            `${textEmoji("roster_short")} ${counted(roster.publishedOpen.length, "open spot")}`,
          ]
        : []),
      ...tally(counts.out, silent),
    );
  } else if (!answers.length) lines.push("No answers yet");
  else {
    const state = lineupState(core, game, ins);
    if (open && state.tone === "short") color = AMBER;
    lines.push(`**${textEmoji("answer_in")} In ${counts.in}** · ${state.text}`);
    const groups = new Map<Position | "any", AnswerRow[]>();
    for (const row of ins) {
      const first = readRanking(sql, row.person_id)?.ranking;
      const group = POSITIONS.find((p) => first?.[p] === 1) ?? ("any" as const);
      groups.set(group, [...(groups.get(group) ?? []), row]);
    }
    for (const group of [...POSITIONS, "any" as const]) {
      const rows = groups.get(group);
      if (!rows) continue;
      lines.push(
        `${textEmoji(positionEmoji(group))} ${group === "any" ? "Any position" : POSITION_NAMES[group]} · ${rows.map(entry).join(" · ")}`,
      );
    }
    if (maybes.length)
      lines.push(
        `**${textEmoji("answer_maybe")} Maybe ${counts.maybe}** · ${maybes.map(entry).join(" · ")}`,
      );
    lines.push(...tally(counts.out, silent));
  }
  // Seams: My Games (T14b) adds rows here.
  const rows: MessageRows = open
    ? [answerRow(game.id), toolsRow()]
    : [profileRow()];
  const message = richMessage(
    `${teamLogo(game)} ${gameName(game)}`,
    lines,
    rows,
    opponentImage(core, game),
    color,
  );
  const roleIds = settings.ping_role
    ? sql
        .exec<{ role_id: string }>(
          "SELECT role_id FROM team_roles WHERE team_id = ?",
          game.team_id,
        )
        .toArray()
        .map((row) => `<@&${row.role_id}>`)
    : [];
  if (!roleIds.length) return message;
  // The ping is text above the card; only the first publish may notify (the post kind's mentions).
  return {
    ...message,
    components: [
      { type: 10, content: roleIds.join(" ") },
      ...(message.components ?? []),
    ] as Message["components"],
  };
}
