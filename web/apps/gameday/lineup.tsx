import { Link, useSearch } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  FIND_SUB,
  findWho,
  ISSUES_LABEL,
  issueTag,
  LINEUP_METHOD_HELD_CLOSED,
  LINEUP_METHOD_HELD_SAVING,
  noteWords,
} from "../../../src/copy";
import {
  onIce as isIceSlot,
  isSkaterSlot,
  sameSpot,
} from "../../../src/team/lineup-slots";
import { rinkPositionForSlot } from "../../brand";
import { clock, stamp } from "../../team/format";
import { LineupOptions } from "../../team/lineup-options";
import { useTourPlan } from "../../tour/context";
import { Badge, Button, Empty, IconButton, Pending, toast } from "../../ui";
import { usePageChange } from "../../use-page-search";
import { scopedSearch } from "../../workspace";
import { RallyActions } from "../device/phone";
import { DraftCheck } from "../hone/draft";
import { HoneLink } from "../hone/entry";
import { PageSheet } from "../page-actions";
import { alertPlace, inPlace, LineupAlert } from "./alerts";
import { ApprovedControl } from "./approval";
import { DisciplineLine } from "./discipline-line";
import type { DockLine } from "./dock";
import { FindPlayer, samePosition } from "./find-player";
import { GameFrame, type ScreenProps } from "./frame";
import { NudgeButton } from "./game-actions";
import {
  type AnswerState,
  answerWord,
  BANNER_KINDS,
  bannerAlerts,
  effectiveAnswers,
  effectiveLineup,
  effectiveMethod,
  type GameAlert,
  type LineupRow,
  methodOp,
  moveOp,
  slotTitle,
} from "./lineup-model";
import { MethodSwitch } from "./method-switch";
import {
  type AnswerStatus,
  arrival,
  effectiveMarks,
  type Game,
  gameTeam,
  markWord,
  type Person,
  type RollRow,
} from "./ops";
import { Jersey } from "./parts";
import { PhoneRow } from "./phone";
import { PlayoffLine } from "./playoff-line";
import { Tactics, useGamePlace } from "./tactics";

const FindSubPanel = lazy(() =>
  import("./views/find-sub").then(({ FindSubPanel }) => ({
    default: FindSubPanel,
  })),
);

import { useWaitlist, WaitlistPanel, waitingCount } from "./waitlist";

type Chip = "maybe" | "in" | "short" | "none" | "out" | "waitlist" | "issues";
const answerChip = (status: string | undefined): Chip | null =>
  status === "in"
    ? "in"
    : status === "out" || status === "scratch"
      ? "out"
      : status === "maybe"
        ? "maybe"
        : status
          ? null
          : "none";
/** The tags a person carries for this game: exceptions only, an eligible player has none. */
const tagsOf = (person: Person | undefined) =>
  (person?.issues ?? []).flatMap((issue) => {
    const tag = issueTag(issue);
    return tag ? [{ ...tag, kind: issue.kind }] : [];
  });
const ORDINAL = ["", "1st", "2nd", "3rd"];
const choice = (rank: number | null | undefined) =>
  rank && rank > 1 ? `${ORDINAL[rank] ?? `${rank}th`} choice` : null;
/** The groups of people with no place tonight, folded under the lineup. */
const FOLDED: [string, (status: string | undefined) => boolean][] = [
  ["Maybe", (status) => status === "maybe"],
  ["No reply", (status) => !status],
  ["Out", (status) => status === "out" || status === "scratch"],
];

/** Alerts this person dismissed on this device, per server and game; the alert stays open for everyone else. Entries older than 30 days are dropped on the next dismissal. */
const DISMISSED = "sharpen-gameday-dismissed:";
const DISMISSED_DAYS = 30;
const dismissedKey = (game: Game) =>
  `${DISMISSED}${game.guildId}:${game.viewer.discordId}:${game.id}`;
const readDismissed = (game: Game) => {
  try {
    const stored = JSON.parse(
      localStorage.getItem(dismissedKey(game)) ?? "null",
    ) as { ids: string[] } | null;
    return new Set<string>(stored?.ids ?? []);
  } catch {
    return new Set<string>();
  }
};
const writeDismissed = (game: Game, ids: Set<string>) => {
  const now = Date.now();
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(DISMISSED)) continue;
    try {
      const at = (
        JSON.parse(localStorage.getItem(key) ?? "null") as {
          at?: number;
        } | null
      )?.at;
      if (typeof at !== "number" || now - at > DISMISSED_DAYS * 86_400_000)
        localStorage.removeItem(key);
    } catch {
      localStorage.removeItem(key);
    }
  }
  localStorage.setItem(
    dismissedKey(game),
    JSON.stringify({ ids: [...ids], at: now }),
  );
};

export function Lineup(props: ScreenProps) {
  const { game, online, ops, send, sendInOrder, conflicts } = props;
  const scope = useSearch({ strict: false });
  const update = usePageChange();
  const { player, fill, selectPlayer, selectSlot, close } = useGamePlace();
  const [find, setFind] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(() => readDismissed(game));
  /** Alerts acted on here; kept as "Dealt with" until dismissed, so the list never jumps. */
  const [acted, setActed] = useState(new Map<string, GameAlert>());
  const [receipt, setReceipt] = useState<{
    person: Person;
    text: string;
    undo: AnswerStatus | null;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const people = useMemo(
    () => new Map(game.people.map((person) => [person.id, person])),
    [game.people],
  );
  const lineup = useMemo(() => effectiveLineup(game, ops), [game, ops]);
  const method = useMemo(() => effectiveMethod(game, ops), [game, ops]);
  const enabled = method?.lineupEnabled !== false;
  const showMethod = enabled && game.honeEnabled !== false && !!method;
  const CHIPS: [Chip, string][] = [
    ["in", "In"],
    enabled ? ["short", "Short"] : ["maybe", "Maybe"],
    ["none", "No reply"],
    ["out", "Out"],
    ["waitlist", "Waitlist"],
    ["issues", ISSUES_LABEL],
  ];

  const selected = CHIPS.find(([id]) => id === scope.show)?.[0] ?? null;
  const sheet = player ? people.get(player) : undefined;
  const chip =
    !enabled && (!selected || selected === "short")
      ? "in"
      : enabled && selected === "maybe"
        ? null
        : selected;
  const answers = useMemo(() => effectiveAnswers(game, ops), [game, ops]);
  const waiting = waitingCount(
    useWaitlist(game, online, chip === "waitlist").data,
  );
  /** What a player said with their answer: how they arrive or leave, and their note. Nothing for on time. */
  const said = (personId: string | null | undefined) => {
    const saved = game.answers.find((item) => item.personId === personId);
    return [arrival(saved), noteWords(saved?.note)].filter(Boolean) as string[];
  };
  const placed = new Map<string, LineupRow>();
  for (const group of lineup.groups)
    for (const row of group.rows)
      if (row.personId) placed.set(row.personId, row);
  const published = new Map(
    (game.roster?.published?.slots ?? []).map((s) => [s.personId, s.slot]),
  );
  const ranks = new Map(
    (game.roster?.slots ?? []).map((slot) => [slot.slot, slot.rankUsed]),
  );
  const roster = enabled ? game.roster : null;
  const { beforeStart, lineupOpen, opens } = props.time;
  const staged = roster?.staged ?? 0;
  const isPublished = roster?.state === "published";
  const lineupHeld = conflicts.some(
    (conflict) =>
      conflict.gameId === game.id &&
      (conflict.kind === "roster" || conflict.kind === "answer"),
  );

  const open = lineup.groups.flatMap((group) =>
    group.rows.filter((row) => !row.personId && isIceSlot(row.slot)),
  );
  const flagged = game.people.filter((person) =>
    tagsOf(person).some((tag) => tag.tone === "warning"),
  );
  const issueCount = flagged.length;
  const groupOf = (person: Person) => {
    const answer = answers.get(person.id);
    if (!enabled && answer?.status === "in") {
      if (person.suspended) return "out";
      if (answer.waiting) return "waitlist";
    }
    return answerChip(answer?.status);
  };
  const count = (value: Chip) =>
    value === "issues"
      ? flagged.length
      : value === "short"
        ? open.length
        : value === "waitlist"
          ? waiting
          : game.people.filter((person) => groupOf(person) === value).length;
  const answer = (person: Person, status: AnswerStatus) => {
    const before = answers.get(person.id)?.status;
    setReceipt({
      person,
      text: `${person.name} · ${answerWord(status)}`,
      undo:
        before === "in" || before === "maybe" || before === "out"
          ? before
          : null,
    });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setReceipt(null), 6000);
    void send({
      action: "availability-for",
      gameId: game.id,
      personId: person.id,
      status,
      expectedVersion: answers.get(person.id)?.version ?? null,
    });
  };
  const move = (from: string, to: string) => void send(moveOp(game, from, to));

  const run = async (
    action: "roster-rebuild" | "roster-publish" | "roster-update",
    done: string,
  ) => {
    setBusy(true);
    try {
      const result = (await sendInOrder({
        action,
        gameId: game.id,
        expectedRevision: game.roster?.revision ?? null,
      })) as { saved?: boolean } | undefined;
      if (result?.saved) toast(done);
    } catch (error) {
      toast((error as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  // Banners keep one order by kind, so one dealt with never moves the rest.
  const rank = (alert: GameAlert) =>
    (BANNER_KINDS as readonly string[]).indexOf(alert.kind);
  const shownBanners = [
    ...bannerAlerts(game),
    ...[...acted.values()].filter(
      (alert) => !game.alerts.some((item) => item.id === alert.id),
    ),
  ]
    .filter((alert) => inPlace(game, alert.id))
    .filter((alert) => !dismissed.has(alert.id))
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  const dismiss = (alert: GameAlert) => {
    const next = new Set(dismissed).add(alert.id);
    writeDismissed(game, next);
    setDismissed(next);
  };

  /** An alert sits in the group it is about; one with no group shown goes above the lineup. */
  const groupTitles = new Set(lineup.groups.map((group) => group.title));
  const placeOf = (alert: GameAlert) => {
    const place = alertPlace(alert);
    return !chip && roster && place && groupTitles.has(place) ? place : null;
  };
  const topBanners = shownBanners.filter((alert) => !placeOf(alert));
  const alertView = (alert: GameAlert) => (
    <li key={alert.id}>
      <LineupAlert
        alert={alert}
        game={game}
        canAct={online && lineupOpen}
        dealt={!game.alerts.some((item) => item.id === alert.id)}
        send={(payload) => {
          setActed((before) => new Map(before).set(alert.id, alert));
          return send(payload);
        }}
        onStep={props.onStep}
        onDismiss={() => dismiss(alert)}
      />
    </li>
  );

  const rowView = (row: LineupRow, same: boolean) => {
    const person = row.personId ? people.get(row.personId) : undefined;
    const state = row.personId ? answers.get(row.personId) : undefined;
    const before = row.personId ? published.get(row.personId) : undefined;
    const note = [
      same ? null : row.position,
      choice(ranks.get(row.slot)),
      person && !person.discordId ? "(no Discord)" : null,
      ...said(row.personId),
      isPublished && row.personId && !sameSpot(before, row.slot)
        ? "Not published"
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const exception =
      state?.status === "out" || state?.status === "scratch"
        ? (["Out", "neutral"] as const)
        : state?.status === "maybe"
          ? (["Maybe", "warning"] as const)
          : null;
    return (
      <li
        key={row.slot}
        className={`player-row${row.queued || state?.queued ? " is-queued" : ""}`}
      >
        <button
          type="button"
          className="player-row-label"
          disabled={!beforeStart && !person}
          onClick={() =>
            person ? selectPlayer(person.id) : selectSlot(row.slot)
          }
        >
          <Jersey number={person?.number} />
          <span className="player-name">
            <strong>{person?.name ?? "Open"}</strong>
            {note && <small>{note}</small>}
          </span>
          {exception && <Badge tone={exception[1]}>{exception[0]}</Badge>}
          {tagsOf(person).map((tag) => (
            <Badge key={tag.kind} tone={tag.tone}>
              {tag.text}
            </Badge>
          ))}
        </button>
      </li>
    );
  };

  const unplaced = game.people.filter((person) => !placed.has(person.id));
  const listed =
    chip === "issues"
      ? flagged
      : chip && chip !== "short" && chip !== "waitlist"
        ? game.people.filter((person) => groupOf(person) === chip)
        : [];

  const status: DockLine =
    receipt && lineupOpen
      ? {
          now: true,
          text: receipt.text,
          action: receipt.undo ? (
            <Button
              variant="quiet"
              onClick={() => {
                const { person, undo } = receipt;
                answer(person, undo as AnswerStatus);
                setReceipt(null);
              }}
            >
              Undo
            </Button>
          ) : undefined,
        }
      : {
          text:
            beforeStart && !lineupOpen
              ? `${enabled ? "Lineup edits" : "Reply edits"} open ${stamp(opens, game.timeZone)}`
              : !enabled
                ? `${game.people.length - (count("none") ?? 0)} of ${game.people.length} replied`
                : !roster
                  ? `In ${count("in")}`
                  : isPublished
                    ? `Published ${clock(roster.published?.at ?? game.startsAt, game.timeZone)}${staged ? ` · ${staged} ${staged === 1 ? "change" : "changes"}` : ""}`
                    : `In ${count("in")} · Draft${issueCount ? ` · ${issueCount} ${issueCount === 1 ? "issue" : "issues"}` : ""}`,
        };

  const disabled =
    !online || !lineupOpen || busy || lineupHeld || Boolean(method?.queued);
  const planning =
    online &&
    beforeStart &&
    game.kind !== "practice" &&
    !game.result &&
    !busy &&
    !ops.length &&
    !props.held &&
    !conflicts.length &&
    (!chip || chip === "short");
  const onIce = roster?.slots.some(
    (slot) =>
      rinkPositionForSlot(slot.slot) &&
      (!slot.personId || people.has(slot.personId)),
  );
  const steps: string[] = [];
  if (planning && enabled && method?.matchPositions !== false) {
    if (isPublished && onIce) steps.push("gd-line-published");
    else if (lineupOpen && !roster && game.people.length)
      steps.push("gd-line-in", "gd-line-build");
    else if (lineupOpen && onIce) {
      if (showMethod)
        steps.push(
          method.method === "smart" ? "gd-line-method" : "gd-line-traditional",
        );
      steps.push(
        open.length ? "gd-line-short" : "gd-line-in",
        "gd-line-preview",
      );
    }
  }
  useTourPlan("rallyLine", {
    subject: `${game.id}:${roster?.revision ?? "new"}`,
    steps,
    offer: !isPublished && !chip,
  });
  const actions = !enabled ? (
    <Button variant="primary" onClick={() => setFind(true)}>
      <Search size={17} aria-hidden />
      Find player
    </Button>
  ) : !roster ? (
    <Button
      variant="primary"
      disabled={disabled}
      onClick={() => void run("roster-rebuild", "Lineup built")}
    >
      Build lineup
    </Button>
  ) : (
    <Button
      variant="primary"
      disabled={disabled || (isPublished && staged === 0)}
      onClick={() =>
        void run(
          isPublished ? "roster-update" : "roster-publish",
          isPublished ? "Lineup updated" : "Lineup published",
        )
      }
    >
      {isPublished ? "Update lineup" : "Publish lineup"}
    </Button>
  );

  const findRows: RollRow[] = game.people.map((person) => ({
    person,
    position: null,
    runningLateAt: null,
    timing: arrival(
      game.answers.find((answer) => answer.personId === person.id),
    ),
    answer: answers.get(person.id)?.status ?? null,
  }));

  return (
    <GameFrame
      props={props}
      status={status}
      aside={
        roster &&
        !roster.slots.some((s) => isSkaterSlot(s.slot)) && (
          <Tactics
            props={props}
            lineup={lineup.groups}
            onSelect={(row) => {
              const person = row.personId && people.get(row.personId);
              if (person) selectPlayer(person.id);
              else if (beforeStart) selectSlot(row.slot);
            }}
          />
        )
      }
      actions={actions}
      tools={
        roster && (
          <IconButton label="Find player" onClick={() => setFind(true)}>
            <Search size={17} aria-hidden />
          </IconButton>
        )
      }
      options={
        <>
          {beforeStart && (!enabled || method?.matchPositions === false) && (
            <Link
              className="button button--secondary"
              to="/apps/gameday/team/$view"
              params={{ view: "find-sub" }}
              search={scopedSearch(scope, game.guildId, {
                team: game.teamId,
                game: game.id,
                kind: "skater",
              })}
            >
              {findWho("skater", null)}
            </Link>
          )}
          {roster && !isPublished && (
            <Button
              disabled={disabled}
              onClick={() => void run("roster-rebuild", "Lineup rebuilt")}
            >
              Rebuild
            </Button>
          )}
        </>
      }
      layers={
        <>
          {sheet && (
            <PlayerSheet
              game={game}
              ops={ops}
              lineup={lineup.groups}
              people={people}
              answers={answers}
              person={sheet}
              slot={roster ? (placed.get(sheet.id)?.slot ?? null) : null}
              frozen={!lineupOpen}
              send={send}
              online={online}
              onAnswer={(status) => answer(sheet, status)}
              onMove={(from, to) => {
                move(from, to);
                close();
              }}
              onClose={close}
            />
          )}
          {fill && beforeStart && open.some((row) => row.slot === fill) && (
            <FillSlot
              game={game}
              people={people}
              lineup={lineup.groups}
              fill={fill}
              move={lineupOpen ? move : undefined}
              onClose={close}
            />
          )}
          {find && (
            <FindPlayer
              rows={findRows}
              marks={effectiveMarks(game.attendance, ops, game.id, [])}
              onClose={() => setFind(false)}
              onPick={(row) => {
                setFind(false);
                selectPlayer(row.person.id);
              }}
            />
          )}
        </>
      }
    >
      <h2 className="sr-only">{enabled ? "Lineup" : "Replies"}</h2>
      {online && (
        <RallyActions
          game={game}
          published={
            enabled && game.roster?.published?.at
              ? game.roster.published.at * 1000
              : undefined
          }
        />
      )}
      {method && (
        <div className="gd-lineup-choices">
          <LineupOptions
            lineupEnabled={enabled}
            matchPositions={method.matchPositions}
            disabled={!beforeStart || method.queued || busy}
            onChange={(patch) =>
              void send({
                action: "lineup-method",
                gameId: game.id,
                teamId: game.teamId,
                ...patch,
              })
            }
          />
        </div>
      )}
      {showMethod && (
        <MethodSwitch
          method={method.method}
          queued={method.queued}
          leagueLinked={game.leagueLinked ?? false}
          reason={
            !beforeStart
              ? LINEUP_METHOD_HELD_CLOSED
              : method.queued
                ? LINEUP_METHOD_HELD_SAVING
                : null
          }
          onChange={(next) => void send(methodOp(game, next))}
        />
      )}
      {showMethod &&
        beforeStart &&
        method.method === "smart" &&
        !method.queued &&
        !lineupHeld &&
        !ops.length && (
          <DraftCheck
            game={game}
            onSwap={(from, to, evidenceVersion) =>
              void send({ ...moveOp(game, from, to), evidenceVersion })
            }
            disabled={busy || !lineupOpen || !online}
          />
        )}
      <fieldset className="filter-chips">
        <legend className="sr-only">Show</legend>
        <div className="segmented">
          {CHIPS.map(([value, label]) => (
            <Button
              key={value}
              variant="secondary"
              className={
                value === "short" && open.length ? "is-warning" : undefined
              }
              data-tour={
                value === "in"
                  ? "gd-line-in"
                  : value === "short" && open.length
                    ? "gd-line-short"
                    : undefined
              }
              aria-pressed={chip === value}
              disabled={value === "issues" && !flagged.length}
              onClick={() =>
                update({ show: chip === value ? undefined : value })
              }
            >
              {label} <b>{count(value) ?? "\u00a0"}</b>
            </Button>
          ))}
        </div>
      </fieldset>
      {topBanners.length > 0 && (
        <ul className="alert-list">{topBanners.map(alertView)}</ul>
      )}
      {chip === "none" && beforeStart && (
        <NudgeButton game={game} online={online} send={sendInOrder} />
      )}
      {chip === "waitlist" ? (
        <WaitlistPanel
          game={game}
          online={online}
          frozen={!beforeStart}
          ops={ops}
          send={(payload) => send(payload)}
        />
      ) : chip && chip !== "short" ? (
        listed.length === 0 ? (
          <Empty>Nobody.</Empty>
        ) : (
          <div className="player-panel">
            <ul className="player-rows">
              {listed.map((person) => (
                <li className="player-row" key={person.id}>
                  <button
                    type="button"
                    className="player-row-label"
                    onClick={() => selectPlayer(person.id)}
                  >
                    <Jersey number={person.number} />
                    <span className="player-name">
                      <strong>{person.name}</strong>
                      {(() => {
                        const spot = placed.get(person.id);
                        const line = [
                          enabled && spot
                            ? slotTitle(spot.slot)
                            : !enabled &&
                                game.fallbackGoalies?.includes(person.id)
                              ? "Goalie"
                              : null,
                          ...said(person.id),
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        return line && <small>{line}</small>;
                      })()}
                    </span>
                    {tagsOf(person).map((tag) => (
                      <Badge key={tag.kind} tone={tag.tone}>
                        {tag.text}
                      </Badge>
                    ))}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : !roster ? (
        <Empty>
          <span data-tour="gd-line-build">No lineup yet.</span>
        </Empty>
      ) : (
        (() => {
          const groups = lineup.groups
            .map((group) => ({
              ...group,
              same: samePosition(group.rows),
              rows:
                chip === "short"
                  ? group.rows.filter((row) => !row.personId)
                  : group.rows,
            }))
            .filter((group) => group.rows.length);
          // The goalie's ask sits right under the empty goalie seat.
          const seat = groups.findIndex((group) =>
            group.rows.some((row) => !row.personId && row.slot.startsWith("G")),
          );
          const ask = seat >= 0 && beforeStart;
          const section = (group: (typeof groups)[number]) => (
            <section className="player-section" key={group.title}>
              <h3 className="player-group">{group.title}</h3>
              {shownBanners.some((alert) => placeOf(alert) === group.title) && (
                <ul className="alert-list">
                  {shownBanners
                    .filter((alert) => placeOf(alert) === group.title)
                    .map(alertView)}
                </ul>
              )}
              <ul className="player-rows">
                {group.rows.map((row) => rowView(row, group.same))}
              </ul>
            </section>
          );
          const folded = !chip
            ? FOLDED.map(([title, test]) => {
                const rows = unplaced.filter((person) =>
                  test(answers.get(person.id)?.status),
                );
                return rows.length ? (
                  <details className="player-section" key={title}>
                    <summary className="player-group">
                      {title} · {rows.length}
                    </summary>
                    <ul className="player-rows">
                      {rows.map((person) => (
                        <li className="player-row" key={person.id}>
                          <button
                            type="button"
                            className="player-row-label"
                            onClick={() => selectPlayer(person.id)}
                          >
                            <Jersey number={person.number} />
                            <span className="player-name">
                              <strong>{person.name}</strong>
                              {(() => {
                                const line = [
                                  !person.discordId ? "(no Discord)" : null,
                                  ...said(person.id),
                                ]
                                  .filter(Boolean)
                                  .join(" · ");
                                return line && <small>{line}</small>;
                              })()}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null;
              })
            : null;
          const head = ask ? groups.slice(0, seat + 1) : groups;
          const rest = ask ? groups.slice(seat + 1) : [];
          return (
            <>
              <div className="player-panel" key={game.method ?? "none"}>
                {head.map(section)}
                {!rest.length && folded}
              </div>
              {ask && (
                <Suspense fallback={<Pending />}>
                  <FindSubPanel
                    guild={game.guildId}
                    team={game.teamId}
                    gameId={game.id}
                    startsAt={game.startsAt}
                    serverClock={game.serverClock}
                    kind="goalie"
                    position={null}
                    goalieVacancy={
                      planning &&
                      !lineup.groups.some((group) =>
                        group.rows.some(
                          (row) => row.slot.startsWith("G") && row.personId,
                        ),
                      )
                    }
                    placement={(id) => {
                      const from = placed.get(id);
                      const goal = open.find((row) => row.slot.startsWith("G"));
                      if (!from?.slot.startsWith("UN") || !goal) return null;
                      return (
                        <Button
                          variant="primary"
                          disabled={disabled || from.queued || goal.queued}
                          onClick={() => move(from.slot, goal.slot)}
                        >
                          Place {people.get(id)?.name} in goal
                        </Button>
                      );
                    }}
                  />
                </Suspense>
              )}
              {rest.length > 0 && (
                <div className="player-panel">
                  {rest.map(section)}
                  {folded}
                </div>
              )}
            </>
          );
        })()
      )}
    </GameFrame>
  );
}

export function FillSlot({
  game,
  fill,
  lineup,
  people,
  move,
  onClose,
}: {
  game: Game;
  fill: string;
  lineup: ReturnType<typeof effectiveLineup>["groups"];
  people: Map<string, Person>;
  move?: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const scope = useSearch({ strict: false });
  return (
    <PageSheet title={slotTitle(fill)} onClose={onClose}>
      <Link
        className="button button--secondary"
        to="/apps/gameday/team/$view"
        params={{ view: "find-sub" }}
        search={scopedSearch(scope, game.guildId, {
          team: game.teamId,
          game: game.id,
          kind: fill.startsWith("G") ? "goalie" : "skater",
          position:
            lineup
              .flatMap((group) => group.rows)
              .find((row) => row.slot === fill)?.position ?? "",
        })}
      >
        {FIND_SUB}
      </Link>
      {(() => {
        if (!move) return null;
        const from = lineup
          .flatMap((group) => group.rows)
          .filter((row) => row.personId && !isIceSlot(row.slot));
        return from.length === 0 ? (
          <Empty>Nobody to move in.</Empty>
        ) : (
          <ul className="player-rows">
            {from.map((row) => {
              const person = people.get(row.personId as string);
              return (
                <li className="player-row" key={row.slot}>
                  <button
                    type="button"
                    className="player-row-label"
                    onClick={() => {
                      move(row.slot, fill);
                      onClose();
                    }}
                  >
                    <Jersey number={person?.number} />
                    <span className="player-name">
                      <strong>{person?.name}</strong>
                      <small>{slotTitle(row.slot)}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        );
      })()}
    </PageSheet>
  );
}

/** A player: their answer, their place tonight, and a message. */
export function PlayerSheet({
  game,
  ops,
  lineup,
  people,
  answers,
  person,
  slot,
  frozen,
  send,
  online,
  onAnswer,
  onMove,
  onClose,
}: {
  game: Game;
  ops: ScreenProps["ops"];
  lineup: ReturnType<typeof effectiveLineup>["groups"];
  people: Map<string, Person>;
  answers: Map<string, AnswerState>;
  person: Person;
  slot: string | null;
  frozen: boolean;
  send: ScreenProps["send"];
  online: boolean;
  onAnswer: (status: AnswerStatus) => void;
  onMove: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const answer = answers.get(person.id);
  const mark = effectiveMarks(game.attendance, ops, game.id, []).get(person.id);
  const saved = game.answers.find((item) => item.personId === person.id);
  const targets = lineup
    .flatMap((group) => group.rows)
    .filter((row) => !sameSpot(row.slot, slot) && isIceSlot(row.slot));
  const spare = game.roster?.slots.find((item) => item.slot.startsWith("SP"));
  const scratch = game.roster?.slots.find((item) => item.slot.startsWith("SC"));
  const label = (row: LineupRow) => {
    const other = row.personId ? people.get(row.personId) : undefined;
    const place = `${slotTitle(row.slot)}${row.position ? ` ${row.position}` : ""}`;
    return other
      ? `${place} · swap with ${other.number ? `#${other.number} ` : ""}${other.name}`
      : place;
  };
  return (
    <PageSheet title={person.name} onClose={onClose}>
      {person.number && (
        <div className="gd-sheet-jersey">
          <Jersey number={person.number} size={48} />
        </div>
      )}
      <PhoneRow
        guild={game.guildId}
        csrf={game.csrf}
        team={game.teamId}
        personId={person.id}
        mine={game.viewer?.personId === person.id}
      />
      <p className="game-line">
        {[
          saved?.by && !answer?.queued ? `Answered by ${saved.by}` : null,
          mark?.status ? `Roll call ${markWord(mark.status)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <ApprovedControl
        game={game}
        person={person}
        send={send}
        disabled={!online}
      />
      <DisciplineLine discipline={person.discipline} />
      {gameTeam(game)?.hone === "plus" && (
        <HoneLink staff team={game.teamId} player={person.id} section="players">
          Player coaching
        </HoneLink>
      )}
      <PlayoffLine playoff={person.playoff} />
      <fieldset className="filter-chips">
        <legend>Answer</legend>
        <div className="segmented">
          {(["in", "maybe", "out"] as const).map((status) => (
            <Button
              key={status}
              variant="secondary"
              aria-pressed={
                answer?.status === status ||
                (status === "out" && answer?.status === "scratch")
              }
              disabled={frozen}
              onClick={() => onAnswer(status)}
            >
              {answerWord(status)}
            </Button>
          ))}
        </div>
      </fieldset>
      {slot && (
        <label className="field">
          <span>Slot</span>
          <select
            value={slot}
            disabled={frozen}
            onChange={(event) => onMove(slot, event.target.value)}
          >
            <option value={slot}>{slotTitle(slot)}</option>
            {targets.map((row) => (
              <option key={row.slot} value={row.slot}>
                {label(row)}
              </option>
            ))}
            {spare && !slot.startsWith("SP") && (
              <option value={spare.slot}>Spare</option>
            )}
            {scratch && !slot.startsWith("SC") && (
              <option value={scratch.slot}>{slotTitle(scratch.slot)}</option>
            )}
          </select>
        </label>
      )}
    </PageSheet>
  );
}
