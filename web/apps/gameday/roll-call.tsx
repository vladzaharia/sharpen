import { Link } from "@tanstack/react-router";
import { Ellipsis, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { JerseyNumber } from "../../player";
import { clock, plural } from "../../team/format";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  InFlight,
  Sheet,
} from "../../ui";
import type { Op } from "../queue-store";
import { AppShell } from "../shell";
import { gameTitle, type Held } from "./gameday";
import {
  type Conflict,
  effectiveMarks,
  type Game,
  type Live,
  MARK_WORDS,
  type Mark,
  type MarkPayload,
  markWord,
  type Payload,
  type RollGroup,
  type RollRow,
  rollGroups,
} from "./ops";

type Filter = "all" | "missing" | "here" | "late";
const FILTERS: [Filter, string][] = [
  ["missing", "Missing"],
  ["here", "Here"],
  ["late", "Late"],
  ["all", "All"],
];
const BADGE = {
  late: ["Late", "warning"],
  no_show: ["No-show", "error"],
  excused: ["Excused", "neutral"],
} as const;

const minutes = (seconds: number) => {
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

export function RollCall({
  game,
  online,
  ops,
  live,
  held,
  conflicts,
  send,
  discard,
  resolve,
  change,
  signIn,
}: {
  game: Game;
  guild: string;
  online: boolean;
  ops: Op[];
  /** Per-row state: what is on the wire, held, or in conflict. */
  live: Live;
  held: Held | null;
  conflicts: Conflict[];
  send: (payload: Payload) => Promise<void>;
  discard: () => Promise<void>;
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  change: { to: "/apps/gameday"; search: Record<string, string | undefined> };
  signIn: string;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [more, setMore] = useState<RollRow | null>(null);
  const [options, setOptions] = useState(false);
  const [find, setFind] = useState(false);
  const [review, setReview] = useState(false);
  const [confirm, setConfirm] = useState<"all" | "noshow" | null>(null);
  const [receipt, setReceipt] = useState<{
    id: string;
    text: string;
    undo: Mark;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Whoever this device marked: their rows say nothing about who wrote them.
  const mine = useRef(new Set<string>());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const { lineup, others } = useMemo(() => rollGroups(game), [game]);
  const ids = useMemo(
    () => lineup.flatMap((group) => group.rows.map((row) => row.person.id)),
    [lineup],
  );
  const marks = useMemo(
    () => effectiveMarks(game.attendance, ops, game.id, ids, live),
    [game.attendance, game.id, ops, live, ids],
  );
  const statusOf = (id: string) => marks.get(id)?.status ?? null;
  const missing = ids.filter((id) => !statusOf(id));
  const count = (status: Mark) =>
    ids.filter((id) => statusOf(id) === status).length;
  const first = lineup
    .flatMap((group) => group.rows)
    .find((row) => !statusOf(row.person.id));
  const started = now >= game.startsAt * 1000;
  const confirmed = Boolean(game.rollCall.at);
  const closed = game.status === "cancelled" || game.status === "postponed";
  const queued = ops.length;
  const people = new Map(game.people.map((person) => [person.id, person]));

  const mark = (row: RollRow, status: Mark) => {
    const before = statusOf(row.person.id);
    mine.current.add(row.person.id);
    const payload: MarkPayload = {
      action: "attendance-mark",
      gameId: game.id,
      personId: row.person.id,
      status,
      expectedVersion: marks.get(row.person.id)?.version ?? null,
      deviceAt: Date.now(),
    };
    setReceipt({
      id: row.person.id,
      text: `${row.person.number ? `#${row.person.number} ` : ""}${row.person.name} · ${markWord(status)}`.replace(
        "not marked",
        "Cleared",
      ),
      undo: before,
    });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setReceipt(null), 6000);
    void send(payload);
  };
  const tap = (row: RollRow) => {
    const current = statusOf(row.person.id);
    mark(row, current ? null : row.runningLateAt ? "late" : "here");
  };
  const visible = (row: RollRow) => {
    const status = statusOf(row.person.id);
    return filter === "all"
      ? true
      : filter === "missing"
        ? !status
        : filter === "here"
          ? status === "here"
          : status === "late";
  };
  const shown = lineup
    .map((group) => ({ ...group, rows: group.rows.filter(visible) }))
    .filter((group) => group.rows.length);

  const dock = (
    <>
      <div className="dock-line" role="status">
        {receipt ? (
          <>
            <span>{receipt.text}</span>
            <Button
              variant="quiet"
              onClick={() => {
                const row = [...lineup, ...others]
                  .flatMap((group) => group.rows)
                  .find((item) => item.person.id === receipt.id);
                setReceipt(null);
                if (row) mark(row, receipt.undo);
              }}
            >
              Undo
            </Button>
          </>
        ) : confirmed ? (
          <span>
            Confirmed{game.rollCall.by ? ` by ${game.rollCall.by}` : ""}
          </span>
        ) : missing.length && first ? (
          <span>
            Missing {missing.length} · Next{" "}
            {first.person.number ? `#${first.person.number} ` : ""}
            {first.person.name}
          </span>
        ) : (
          <span>Everyone is marked</span>
        )}
      </div>
      {!online ? (
        <p className="scanner-status scanner-status--warning" role="status">
          Offline{queued ? ` · ${queued} not saved` : ""}
        </p>
      ) : queued ? (
        held ? (
          <p className="scanner-status scanner-status--warning" role="alert">
            {held.message}
            {held.signedOut ? (
              <a className="button button--secondary" href={signIn}>
                Sign in
              </a>
            ) : (
              <Button onClick={() => void discard()}>Discard</Button>
            )}
          </p>
        ) : (
          <p className="scanner-status">
            <InFlight>Saving…</InFlight>
          </p>
        )
      ) : null}
      {conflicts.length > 0 && (
        <div className="dock-line" role="status">
          <span>{plural(conflicts.length, "change")} not applied</span>
          <Button onClick={() => setReview(true)}>Review</Button>
        </div>
      )}
      <div className="scan-footer">
        <div className="scan-primary">
          {!closed && !confirmed && started && missing.length > 0 && (
            <Button variant="primary" onClick={() => setConfirm("noshow")}>
              Mark {missing.length} no-show
            </Button>
          )}
          {!closed && !confirmed && missing.length === 0 && ids.length > 0 && (
            <Button
              variant="primary"
              onClick={() =>
                void send({ action: "attendance-confirm", gameId: game.id })
              }
            >
              Confirm roll call
            </Button>
          )}
        </div>
        <Button onClick={() => setFind(true)}>
          <Search size={17} aria-hidden /> Find player
        </Button>
        <Button onClick={() => setOptions(true)}>
          <SlidersHorizontal size={17} aria-hidden /> Options
        </Button>
      </div>
    </>
  );

  return (
    <AppShell
      app="gameday"
      title="Game Day"
      label="Game Day"
      brand
      dock={dock}
      options={
        options
          ? {
              title: "Options",
              onClose: () => setOptions(false),
              children: (
                <>
                  <p className="game-line">{gameTitle(game)}</p>
                  <Link className="button button--secondary" {...change}>
                    Change game
                  </Link>
                  <Button
                    disabled={closed || confirmed || missing.length === 0}
                    onClick={() => {
                      setOptions(false);
                      setConfirm("all");
                    }}
                  >
                    All showed
                  </Button>
                </>
              ),
            }
          : undefined
      }
    >
      <div className="app-page game-page">
        <div className="game-body">
          <header className="game-header">
            <h2>{gameTitle(game)}</h2>
            <p>
              {started ? "Started" : "Starts"}{" "}
              {clock(game.startsAt, game.timeZone)}
              {!started && ` · in ${minutes(game.startsAt - now / 1000)}`}
              {game.rink ? ` · ${game.rink}` : ""}
            </p>
          </header>
          {closed ? (
            <Empty
              action={
                <Link className="button button--secondary" {...change}>
                  Change game
                </Link>
              }
            >
              {game.status === "cancelled" ? "Cancelled." : "Postponed."}
            </Empty>
          ) : (
            <>
              <fieldset className="filter-chips">
                <legend className="sr-only">Show</legend>
                {FILTERS.map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className="chip"
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                  >
                    {label}
                    {value === "missing" && ` ${missing.length}`}
                    {value === "here" && ` ${count("here")}`}
                    {value === "late" && ` ${count("late")}`}
                  </button>
                ))}
              </fieldset>
              {shown.length === 0 && (
                <Empty>
                  {filter === "missing"
                    ? "Everyone is marked."
                    : "Nobody here yet."}
                </Empty>
              )}
              {shown.map((group) => (
                <Group
                  key={group.title}
                  group={group}
                  marks={marks}
                  game={game}
                  mine={mine.current}
                  onTap={tap}
                  onMore={setMore}
                />
              ))}
              {filter === "all" &&
                others.map((group) => (
                  <details className="roster-fold" key={group.title}>
                    <summary>
                      {group.title} · {group.rows.length}
                    </summary>
                    <Rows
                      rows={group.rows}
                      marks={marks}
                      game={game}
                      mine={mine.current}
                      onTap={tap}
                      onMore={setMore}
                    />
                  </details>
                ))}
            </>
          )}
        </div>
      </div>
      {more && (
        <Sheet title={more.person.name} onClose={() => setMore(null)}>
          <div className="more-actions">
            {(["here", "late", "no_show", "excused"] as const).map((status) => (
              <Button
                key={status}
                variant={
                  statusOf(more.person.id) === status ? "primary" : "secondary"
                }
                onClick={() => {
                  mark(more, status);
                  setMore(null);
                }}
              >
                {MARK_WORDS[status]}
              </Button>
            ))}
            <Button
              disabled={!statusOf(more.person.id)}
              onClick={() => {
                mark(more, null);
                setMore(null);
              }}
            >
              Clear
            </Button>
          </div>
        </Sheet>
      )}
      {find && (
        <FindPlayer
          game={game}
          marks={marks}
          rows={[...lineup, ...others].flatMap((group) => group.rows)}
          onClose={() => setFind(false)}
          onPick={(row) => {
            setFind(false);
            setMore(row);
          }}
        />
      )}
      {review && (
        <Sheet
          title="Not applied"
          onClose={() => setReview(false)}
          footer={<Button onClick={() => setReview(false)}>Close</Button>}
        >
          <ul className="conflict-list">
            {conflicts.map((conflict) => (
              <li key={conflict.opId}>
                <strong>{people.get(conflict.personId)?.name}</strong>
                <p>
                  {conflict.by ?? "Someone"} marked{" "}
                  {markWord(conflict.current.status)}
                </p>
                <p>You marked {markWord(conflict.mine)}</p>
                <div className="actions">
                  <Button onClick={() => void resolve(conflict, false)}>
                    Keep
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => void resolve(conflict, true)}
                  >
                    Replace
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {confirm === "all" && (
        <ConfirmDialog
          title="All showed"
          confirm="All showed"
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            void send({
              action: "attendance-all-showed",
              gameId: game.id,
              noShow: [],
            });
          }}
        >
          <p>Mark {plural(missing.length, "player")} here and confirm.</p>
        </ConfirmDialog>
      )}
      {confirm === "noshow" && (
        <ConfirmDialog
          title={`Mark ${missing.length} no-show`}
          confirm="Confirm no-show"
          tone="danger"
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null);
            for (const id of missing)
              void send({
                action: "attendance-mark",
                gameId: game.id,
                personId: id,
                status: "no_show",
                expectedVersion: marks.get(id)?.version ?? null,
                deviceAt: Date.now(),
              });
            void send({ action: "attendance-confirm", gameId: game.id });
          }}
        >
          <p>
            {missing
              .map((id) => people.get(id)?.name)
              .filter(Boolean)
              .join(", ")}
          </p>
        </ConfirmDialog>
      )}
    </AppShell>
  );
}

type RowProps = {
  marks: ReturnType<typeof effectiveMarks>;
  game: Game;
  mine: Set<string>;
  onTap: (row: RollRow) => void;
  onMore: (row: RollRow) => void;
};

function Group({ group, ...props }: RowProps & { group: RollGroup }) {
  return (
    <section className="roster-group">
      <h3>{group.title}</h3>
      <Rows rows={group.rows} {...props} />
    </section>
  );
}

function Rows({
  rows,
  marks,
  game,
  mine,
  onTap,
  onMore,
}: RowProps & { rows: RollRow[] }) {
  return (
    <ul className="player-rows">
      {rows.map((row) => {
        const state = marks.get(row.person.id);
        const status = state?.status ?? null;
        const saved = game.attendance.find((a) => a.personId === row.person.id);
        const badge = status && status !== "here" ? BADGE[status] : undefined;
        const note =
          row.runningLateAt && !status
            ? `Running late · ${clock(row.runningLateAt, game.timeZone)}`
            : state?.queued
              ? undefined
              : saved?.by && status && !mine.has(row.person.id)
                ? `Marked by ${saved.by}`
                : undefined;
        return (
          <li
            key={row.person.id}
            className={`player-row player-row--${status ?? (row.runningLateAt ? "running" : "none")}${state?.queued ? " is-queued" : ""}`}
          >
            <button
              type="button"
              className="player-row-label"
              aria-pressed={Boolean(status)}
              onClick={() => onTap(row)}
            >
              <span className="roll-mark" aria-hidden />
              {row.person.number && <JerseyNumber number={row.person.number} />}
              <span className="player-name">
                <strong>{row.person.name}</strong>
                {(row.position || note) && (
                  <small>
                    {[row.position, note].filter(Boolean).join(" · ")}
                  </small>
                )}
              </span>
              {status === "here" && <span className="sr-only">Here</span>}
              {badge && <Badge tone={badge[1]}>{badge[0]}</Badge>}
            </button>
            <IconButton
              variant="quiet"
              label={`More for ${row.person.name}`}
              onClick={() => onMore(row)}
            >
              <Ellipsis size={18} aria-hidden />
            </IconButton>
          </li>
        );
      })}
    </ul>
  );
}

function FindPlayer({
  rows,
  marks,
  game,
  onClose,
  onPick,
}: {
  rows: RollRow[];
  marks: ReturnType<typeof effectiveMarks>;
  game: Game;
  onClose: () => void;
  onPick: (row: RollRow) => void;
}) {
  const [text, setText] = useState("");
  const query = text.trim().toLowerCase();
  const seen = new Set<string>();
  const found = rows.filter((row) => {
    if (seen.has(row.person.id)) return false;
    seen.add(row.person.id);
    return (
      !query ||
      row.person.name.toLowerCase().includes(query) ||
      (row.person.number ?? "") === query.replace("#", "")
    );
  });
  return (
    <Sheet title="Find player" onClose={onClose}>
      <input
        type="search"
        aria-label="Name or number"
        placeholder="Name or number"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {found.length === 0 ? (
        <Empty>No players match.</Empty>
      ) : (
        <ul className="player-rows">
          {found.map((row) => (
            <li className="player-row" key={row.person.id}>
              <button
                type="button"
                className="player-row-label"
                onClick={() => onPick(row)}
              >
                {row.person.number && (
                  <JerseyNumber number={row.person.number} />
                )}
                <span className="player-name">
                  <strong>{row.person.name}</strong>
                  <small>
                    {markWord(marks.get(row.person.id)?.status ?? null).replace(
                      "not marked",
                      game.team?.name ?? "",
                    )}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
