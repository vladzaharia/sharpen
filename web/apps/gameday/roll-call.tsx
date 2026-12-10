import { Link } from "@tanstack/react-router";
import {
  Check,
  Clock,
  MessageSquareX,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { placeWords } from "../../../src/copy";
import { JerseyNumber } from "../../player";
import { clock, plural } from "../../team/format";
import { Badge, Button, ConfirmDialog, Empty, InFlight, Sheet } from "../../ui";
import type { Op } from "../queue-store";
import { AppShell } from "../shell";
import { useGameActions } from "./game-actions";
import { gameTitle, type Held } from "./gameday";
import { answerPhrase } from "./lineup-model";
import {
  type Conflict,
  effectiveMarks,
  type Game,
  type GamePayload,
  type Live,
  MARK_BADGE,
  MARK_WORDS,
  type Mark,
  type MarkPayload,
  markWord,
  type Payload,
  type RollRow,
  type RowState,
  rollGroups,
  tapBounced,
} from "./ops";
import { ConflictLine, ConflictReview } from "./review";
import { GameLogos, panelProps } from "./tabs";

type Filter = "all" | "missing" | "here" | "late";
const FILTERS: [Filter, string][] = [
  ["missing", "Not marked"],
  ["here", "Here"],
  ["late", "Late"],
  ["all", "All"],
];
const MARK_ICON = {
  here: Check,
  late: Clock,
  no_show: X,
  excused: MessageSquareX,
} as const;
const minutes = (seconds: number) => {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

export function RollCall({
  game,
  guild,
  online,
  ops,
  live,
  held,
  conflicts,
  send,
  sendInOrder,
  discard,
  resolve,
  change,
  signIn,
  tabs,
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
  /** Edit, Cancel and Restore go out in turn behind every change queued before them. */
  sendInOrder: (payload: GamePayload) => Promise<unknown>;
  discard: () => Promise<void>;
  resolve: (conflict: Conflict, replace: boolean) => Promise<void>;
  change: { to: "/apps/gameday"; search: Record<string, string | undefined> };
  signIn: string;
  /** The Game Day tabs, at the top of the page. */
  tabs?: ReactNode;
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
  const gameActions = useGameActions({ game, guild, sendInOrder, online });
  const queued = ops.length;
  const people = new Map(game.people.map((person) => [person.id, person]));
  const runningLate = new Set(
    lineup
      .flatMap((group) => group.rows)
      .filter((row) => row.runningLateAt)
      .map((row) => row.person.id),
  );

  const mark = (row: RollRow, status: Mark) => {
    const before = statusOf(row.person.id);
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
    if (tapBounced(bounce.current.get(row.person.id), Date.now())) return;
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
    .map((group) => ({
      ...group,
      same: samePosition(group.rows),
      rows: group.rows.filter(visible),
    }))
    .filter((group) => group.rows.length);

  const rowProps: RowProps = {
    marks,
    game,
    online,
    viewer: game.viewer?.discordId ?? null,
    onTap: tap,
    onMore: setMore,
  };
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
      {ids.length > 0 && (confirmed || (missing.length > 0 && first)) && (
        <div className="dock-line" role="status">
          {confirmed ? (
            <span>
              Confirmed{game.rollCall.by ? ` by ${game.rollCall.by}` : ""}
            </span>
          ) : (
            first && (
              <span>
                Next {first.person.number ? `#${first.person.number} ` : ""}
                {first.person.name}
              </span>
            )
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
      <ConflictLine conflicts={conflicts} onReview={() => setReview(true)} />
      <div className="scan-footer">
        <div className="scan-primary">
          {!closed && !confirmed && started && missing.length > 0 && (
            <Button variant="primary" onClick={() => setConfirm("noshow")}>
              Mark {plural(missing.length, "no-show")}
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
                  {gameActions.menu(() => setOptions(false))}
                </>
              ),
            }
          : undefined
      }
    >
      <div className="app-page game-page">
        <div className="game-body">
          {tabs}
          <div className="game-panel" {...panelProps("roll")}>
            <header className="game-header">
              <GameLogos game={game} />
              <div className="game-title">
                <h2>{gameTitle(game)}</h2>
                <p>
                  {started ? "Started" : "Starts"}{" "}
                  {clock(game.startsAt, game.timeZone)}
                  {!started && ` · in ${minutes(game.startsAt - now / 1000)}`}
                  {game.rink || game.lockerRoom
                    ? ` · ${placeWords(game.rink, game.lockerRoom)}`
                    : ""}
                </p>
              </div>
            </header>
            {closed ? (
              <Empty
                action={
                  <>
                    {gameActions.restore}
                    <Link className="button button--secondary" {...change}>
                      Change game
                    </Link>
                  </>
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
                        <Rows
                          rows={group.rows}
                          same={group.same}
                          {...rowProps}
                        />
                      </section>
                    ))}
                    {filter === "all" &&
                      others.map((group) => (
                        <details className="player-section" key={group.title}>
                          <summary className="player-group">
                            {group.title} · {group.rows.length}
                          </summary>
                          <Rows rows={group.rows} same={false} {...rowProps} />
                        </details>
                      ))}
                  </div>
                )}
              </>
            )}
          </div>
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
        <ConflictReview
          game={game}
          conflicts={conflicts}
          resolve={resolve}
          onClose={() => setReview(false)}
        />
      )}
      {anyway && (
        <ConfirmDialog
          title="Here anyway?"
          confirm="Mark here"
          onClose={() => setAnyway(null)}
          onConfirm={() => {
            const row = anyway;
            setAnyway(null);
            mark(row, "here");
          }}
        >
          <p>
            {anyway.person.name} answered {answerPhrase(anyway.answer)}.
          </p>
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
          title={`Mark ${plural(missing.length, "no-show")}`}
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
      {gameActions.layers}
    </AppShell>
  );
}

type RowProps = {
  marks: Map<string, RowState>;
  game: Game;
  online: boolean;
  viewer: string | null;
  onTap: (row: RollRow) => void;
  onMore: (row: RollRow) => void;
};

/** True when every row of a group has the same position, which its heading already says. */
export const samePosition = (rows: { position: string | null }[]) =>
  rows.every((row) => row.position === rows[0]?.position);

function Rows({
  rows,
  same,
  marks,
  game,
  online,
  viewer,
  onTap,
  onMore,
}: RowProps & { rows: RollRow[]; same: boolean }) {
  return (
    <ul className="player-rows">
      {rows.map((row) => {
        const { person } = row;
        const state = marks.get(person.id);
        const status = state?.status ?? null;
        const saved = game.attendance.find((a) => a.personId === person.id);
        const sync = state?.state ?? "saved";
        const exception =
          sync === "conflict"
            ? "Changed"
            : sync === "held"
              ? "Not saved"
              : null;
        const badge =
          status && status !== "here" ? MARK_BADGE[status] : undefined;
        const waiting = sync === "queued" || sync === "sending";
        const note =
          row.runningLateAt && !status
            ? `Running late · ${clock(row.runningLateAt, game.timeZone)}`
            : !waiting &&
                saved?.by &&
                status &&
                !exception &&
                saved.byId !== viewer
              ? `Marked by ${saved.by}`
              : undefined;
        const position = same ? null : row.position;
        const Icon = status ? MARK_ICON[status] : null;
        const noteId = `note-${person.id}`;
        return (
          <li
            key={person.id}
            className={`player-row player-row--${status ?? (row.runningLateAt ? "running" : "none")}${waiting ? " is-queued" : ""}${sync === "sending" && online ? " is-sending" : ""}${exception ? " is-exception" : ""}`}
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
                {(position || note) && (
                  <small>{[position, note].filter(Boolean).join(" · ")}</small>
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
                {Icon && <Icon size={20} />}
              </span>
            </button>
            <Button
              variant="quiet"
              aria-label={`More for ${person.name}`}
              onClick={() => onMore(row)}
            >
              More
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function FindPlayer({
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
