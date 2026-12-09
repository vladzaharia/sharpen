import { Link } from "@tanstack/react-router";
import {
  Check,
  CircleDashed,
  Clock,
  Ellipsis,
  MessageSquareX,
  Search,
  SlidersHorizontal,
  Timer,
  X,
} from "lucide-react";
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
// Late is a warning; No-show and Excused are outcomes, not failures. Each
// has its own icon and word, so none relies on colour.
const BADGE = {
  late: ["Late", "warning"],
  no_show: ["No-show", "neutral"],
  excused: ["Excused", "neutral"],
} as const;
const MARK_ICON = {
  here: Check,
  late: Clock,
  no_show: X,
  excused: MessageSquareX,
} as const;
/** A second tap on the same row inside this window is a bounce, not a clear. */
const BOUNCE_MS = 600;

const minutes = (seconds: number) => {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

export function RollCall({
  game,
  online,
  ops,
  live,
  held,
  conflicts,
  heldIds = [],
  viewer = null,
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
  /** People whose queued mark the sync is holding; wired from the queue's held head. */
  heldIds?: string[];
  /** The signed-in person's name, so their own marks do not say "Marked by". */
  viewer?: string | null;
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
  const [anyway, setAnyway] = useState<RollRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const bounce = useRef(new Map<string, number>());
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        target?.closest("input, textarea, select, [role=dialog]")
      )
        return;
      event.preventDefault();
      setFind(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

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
  const runningLate = new Set(
    lineup
      .flatMap((group) => group.rows)
      .filter((row) => row.runningLateAt)
      .map((row) => row.person.id),
  );
  const conflicted = new Set(conflicts.map((conflict) => conflict.personId));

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
  // An Out player who shows up is confirmed first; everything else is one tap.
  const request = (row: RollRow, status: Mark) => {
    const out = row.answer === "out" || row.answer === "scratch";
    if (status === "here" && out && statusOf(row.person.id) !== "here")
      return setAnyway(row);
    mark(row, status);
    bounce.current.set(row.person.id, Date.now());
  };
  const tap = (row: RollRow) => {
    if (Date.now() - (bounce.current.get(row.person.id) ?? 0) < BOUNCE_MS)
      return;
    const current = statusOf(row.person.id);
    request(row, current ? null : row.runningLateAt ? "late" : "here");
  };
  const confirmRoll = async () => {
    setConfirming(true);
    try {
      await send({ action: "attendance-confirm", gameId: game.id });
    } finally {
      setConfirming(false);
    }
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

  const rowProps: RowProps = {
    marks,
    game,
    mine: mine.current,
    online,
    held: new Set(heldIds),
    conflicted,
    viewer,
    onTap: tap,
    onMore: setMore,
  };
  const here = count("here");
  const dock = (
    <>
      {receipt && (
        <div className="dock-line" role="status">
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
        </div>
      )}
      {ids.length > 0 && (
        <div className="dock-line" role="status">
          <span>
            Here {here} of {ids.length}
            {!confirmed && missing.length > 0 && first
              ? ` · Next ${first.person.number ? `#${first.person.number} ` : ""}${first.person.name}`
              : ""}
          </span>
          {confirmed && (
            <span>
              Confirmed{game.rollCall.by ? ` by ${game.rollCall.by}` : ""}
            </span>
          )}
        </div>
      )}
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
              disabled={confirming}
              onClick={() => void confirmRoll()}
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
                <div className="segmented">
                  {FILTERS.map(([value, label]) => (
                    <Button
                      key={value}
                      variant="secondary"
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                    >
                      {label}{" "}
                      <b>
                        {value === "missing"
                          ? missing.length
                          : value === "all"
                            ? ids.length
                            : count(value)}
                      </b>
                    </Button>
                  ))}
                </div>
              </fieldset>
              {ids.length === 0 ? (
                <Empty
                  action={
                    <Link className="button button--secondary" {...change}>
                      Change game
                    </Link>
                  }
                >
                  No lineup for this game.
                </Empty>
              ) : shown.length === 0 && filter !== "all" ? (
                <Empty>
                  {filter === "missing"
                    ? "Everyone is marked."
                    : `Nobody ${filter === "here" ? "here" : "late"} yet.`}
                </Empty>
              ) : (
                <div className="player-panel">
                  {shown.map((group) => (
                    <section key={group.title} className="player-section">
                      <h3 className="player-group">{group.title}</h3>
                      <Rows rows={group.rows} {...rowProps} />
                    </section>
                  ))}
                  {filter === "all" &&
                    others.map((group) => (
                      <details className="player-section" key={group.title}>
                        <summary className="player-group">
                          {group.title} · {group.rows.length}
                        </summary>
                        <Rows rows={group.rows} {...rowProps} />
                      </details>
                    ))}
                </div>
              )}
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
                  request(more, status);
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
                  <Button onClick={() => void resolve(conflict, true)}>
                    Replace
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {anyway && (
        <ConfirmDialog
          title="Here anyway?"
          confirm="Mark Here"
          onClose={() => setAnyway(null)}
          onConfirm={() => {
            const row = anyway;
            setAnyway(null);
            mark(row, "here");
          }}
        >
          <p>{anyway.person.name} answered Out.</p>
        </ConfirmDialog>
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
              .map((id) => {
                const name = people.get(id)?.name;
                return name && runningLate.has(id)
                  ? `${name} (running late)`
                  : name;
              })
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
  online: boolean;
  held: Set<string>;
  conflicted: Set<string>;
  viewer: string | null;
  onTap: (row: RollRow) => void;
  onMore: (row: RollRow) => void;
};

function Rows({
  rows,
  marks,
  game,
  mine,
  online,
  held,
  conflicted,
  viewer,
  onTap,
  onMore,
}: RowProps & { rows: RollRow[] }) {
  return (
    <ul className="player-rows">
      {rows.map((row) => {
        const { person } = row;
        const state = marks.get(person.id);
        const status = state?.status ?? null;
        const saved = game.attendance.find((a) => a.personId === person.id);
        const exception = conflicted.has(person.id)
          ? "Not applied"
          : held.has(person.id)
            ? "Not saved"
            : null;
        const badge = status && status !== "here" ? BADGE[status] : undefined;
        const waiting = state?.queued && !exception;
        const note =
          row.runningLateAt && !status
            ? `Running late · ${clock(row.runningLateAt, game.timeZone)}`
            : waiting
              ? online
                ? "Saving"
                : "Saves when online"
              : saved?.by &&
                  status &&
                  !mine.has(person.id) &&
                  saved.by !== viewer
                ? `Marked by ${saved.by}`
                : undefined;
        const Icon = status
          ? MARK_ICON[status]
          : row.runningLateAt
            ? Timer
            : CircleDashed;
        const noteId = `note-${person.id}`;
        return (
          <li
            key={person.id}
            className={`player-row player-row--${status ?? (row.runningLateAt ? "running" : "none")}${waiting ? " is-queued" : ""}${exception ? " is-exception" : ""}`}
          >
            <button
              type="button"
              className="player-row-label"
              aria-label={`Mark ${person.name} ${row.runningLateAt && !status ? "late" : "here"}`}
              aria-describedby={noteId}
              aria-pressed={Boolean(status)}
              onClick={() => onTap(row)}
            >
              {person.number && <JerseyNumber number={person.number} />}
              <span className="player-name">
                <strong>{person.name}</strong>
                {(row.position || note) && (
                  <small>
                    {[row.position, note].filter(Boolean).join(" · ")}
                  </small>
                )}
              </span>
              <span className="sr-only" id={noteId}>
                {[markWord(status), exception, waiting ? "not saved yet" : null]
                  .filter(Boolean)
                  .join(", ")}
              </span>
              {exception ? (
                <Badge tone="warning">{exception}</Badge>
              ) : (
                badge && <Badge tone={badge[1]}>{badge[0]}</Badge>
              )}
              <span className="roll-mark" aria-hidden>
                <Icon size={20} />
              </span>
            </button>
            <IconButton
              variant="quiet"
              label={`More for ${person.name}`}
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
  onClose,
  onPick,
}: {
  rows: RollRow[];
  marks: ReturnType<typeof effectiveMarks>;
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
        <div className="player-panel">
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
                    {(row.position || marks.get(row.person.id)?.status) && (
                      <small>
                        {[
                          row.position,
                          marks.get(row.person.id)?.status
                            ? markWord(marks.get(row.person.id)?.status ?? null)
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
