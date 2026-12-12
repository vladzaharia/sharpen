import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  issueWords,
  MARK_HERE_ANYWAY,
  rollSuspendedTitle,
} from "../../../src/copy";
import { plural } from "../../team/format";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  Sheet,
} from "../../ui";
import { ApprovedControl } from "./approval";
import type { DockLine } from "./dock";
import { GameFrame, type ScreenProps } from "./frame";
import { useGameActions } from "./game-actions";
import { GameChanges } from "./game-changes";
import { answerPhrase } from "./lineup-model";
import {
  effectiveMarks,
  type Game,
  MARK_BADGE,
  MARK_WORDS,
  type Mark,
  type MarkPayload,
  markWord,
  nextMark,
  type Person,
  type RollRow,
  type RowState,
  rollGroups,
} from "./ops";
import { Jersey } from "./parts";
import {
  eligibleAmong,
  inStartWindow,
  publishShort,
  shortBy,
  suspendedOf,
} from "./roll-bar";
import { RollDisc } from "./roll-disc";

type Filter = "all" | "missing" | "here" | "late";
const FILTERS: [Filter, string][] = [
  ["missing", "Not marked"],
  ["here", "Here"],
  ["late", "Late"],
  ["all", "All"],
];

/** Roll call: who is here, one tap each, then confirm. */
export function RollCall(props: ScreenProps) {
  const { game, guild, online, ops, live, send, sendInOrder, change } = props;
  const [filter, setFilter] = useState<Filter>("all");
  const [more, setMore] = useState<RollRow | null>(null);
  const [find, setFind] = useState(false);
  const [confirm, setConfirm] = useState<"all" | "noshow" | null>(null);
  const [anyway, setAnyway] = useState<RollRow | null>(null);
  const [barred, setBarred] = useState<{
    people: Person[];
    go: () => void;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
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
  // The server's clock, carried by the read; the device only counts the time since it arrived.
  const skew = useMemo(() => game.now * 1000 - Date.now(), [game.now]);
  const here = eligibleAmong(
    game.people,
    ids.filter((id) => ["here", "late"].includes(statusOf(id) ?? "")),
  );
  const toStart = confirmed
    ? 0
    : shortBy(
        here,
        game.startMinimum ?? null,
        inStartWindow(game.startsAt, now + skew),
      );
  useEffect(() => {
    publishShort(toStart);
    return () => publishShort(0);
  }, [toStart]);
  const closed = game.status === "cancelled" || game.status === "postponed";
  const gameActions = useGameActions({ game, guild, sendInOrder, online });
  const people = new Map(game.people.map((person) => [person.id, person]));
  const timing = new Map(
    lineup
      .flatMap((group) => group.rows)
      .map((row) => [row.person.id, row.timing]),
  );

  const mark = (row: RollRow, status: Mark, settles = false) => {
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
    void send(payload, { settle: settles });
  };
  // An Out player who shows up is confirmed first; everything else is one tap.
  const request = (row: RollRow, status: Mark, settles = false) => {
    if (
      (status === "here" || status === "late") &&
      statusOf(row.person.id) !== status &&
      suspendedOf([row.person], [row.person.id]).length
    )
      return setBarred({
        people: [row.person],
        go: () => mark(row, status, settles),
      });
    const out = row.answer === "out" || row.answer === "scratch";
    if (status === "here" && out && statusOf(row.person.id) !== "here")
      return setAnyway(row);
    mark(row, status, settles);
  };
  // The disc moves a row one step round the cycle, however fast it is tapped.
  const tap = (row: RollRow) =>
    request(
      row,
      nextMark(statusOf(row.person.id), Boolean(row.runningLateAt)),
      true,
    );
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
  const status: DockLine | undefined = receipt
    ? {
        now: true,
        text: receipt.text,
        action: (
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
        ),
      }
    : ids.length > 0 && confirmed
      ? {
          text: `Confirmed${game.rollCall.by ? ` by ${game.rollCall.by}` : ""}`,
        }
      : ids.length > 0 && first
        ? {
            text: `Next ${first.person.number ? `#${first.person.number} ` : ""}${first.person.name}`,
          }
        : undefined;
  const actions = (
    <>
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
    </>
  );

  const layers = (
    <>
      {more && (
        <Sheet title={more.person.name} onClose={() => setMore(null)}>
          <ApprovedControl
            game={game}
            person={more.person}
            send={send}
            disabled={!online}
          />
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
      {barred && (
        <ConfirmDialog
          title={rollSuspendedTitle(barred.people.map((p) => p.name))}
          confirm={MARK_HERE_ANYWAY}
          tone="danger"
          onClose={() => setBarred(null)}
          onConfirm={() => {
            const { go } = barred;
            setBarred(null);
            go();
          }}
        >
          {barred.people.map((person) => {
            const line =
              issueWords(
                person.issues.find((i) => i.kind === "suspended") ?? {
                  kind: "suspended",
                },
                person.name,
              ) ?? "";
            // One name is already the title; the line then carries only the game.
            const tail = line.split(" · ")[1] ?? line;
            return (
              <p key={person.id}>
                {barred.people.length === 1
                  ? tail.charAt(0).toUpperCase() + tail.slice(1)
                  : line}
              </p>
            );
          })}
        </ConfirmDialog>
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
            const showAll = () =>
              void send({
                action: "attendance-all-showed",
                gameId: game.id,
                noShow: [],
              });
            const barredIds = suspendedOf(game.people, missing);
            if (barredIds.length) setBarred({ people: barredIds, go: showAll });
            else showAll();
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
                const note = timing.get(id);
                return name && note ? `${name} (${note.toLowerCase()})` : name;
              })
              .filter(Boolean)
              .join(", ")}
          </p>
        </ConfirmDialog>
      )}
      {gameActions.layers}
    </>
  );

  return (
    <GameFrame
      props={props}
      status={status}
      actions={actions}
      tools={
        <IconButton label="Find player" onClick={() => setFind(true)}>
          <Search size={17} aria-hidden />
        </IconButton>
      }
      options={
        <Button
          disabled={closed || confirmed || missing.length === 0}
          onClick={() => setConfirm("all")}
        >
          All showed
        </Button>
      }
      layers={layers}
    >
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
          <GameChanges game={game} guild={guild} />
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
                  <Rows rows={group.rows} same={group.same} {...rowProps} />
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
    </GameFrame>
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
  viewer,
  onTap,
  onMore,
}: RowProps & { rows: RollRow[]; same: boolean }) {
  return (
    <ul className="player-rows">
      {rows.map((row, at) => {
        const { person } = row;
        const state = marks.get(person.id);
        const status = state?.status ?? null;
        const saved = game.attendance.find((a) => a.personId === person.id);
        const sync = state?.state ?? "saved";
        const exception =
          sync === "conflict"
            ? "Changed"
            : sync === "held"
              ? "Couldn’t save"
              : null;
        const badge =
          status && status !== "here" ? MARK_BADGE[status] : undefined;
        const waiting = sync === "queued" || sync === "sending";
        const note =
          row.timing && (!status || status === "late")
            ? row.timing
            : !waiting &&
                saved?.by &&
                status &&
                !exception &&
                saved.byId !== viewer
              ? `Marked by ${saved.by}`
              : undefined;
        const position = same ? null : row.position;
        const noteId = `note-${person.id}`;
        return (
          <li
            key={person.id}
            className={`player-row roll-row player-row--${status ?? (row.runningLateAt ? "running" : "none")}${waiting ? " is-queued" : ""}${exception ? " is-exception" : ""}`}
          >
            <RollDisc
              name={person.name}
              number={person.number}
              status={status}
              runningLate={Boolean(row.runningLateAt)}
              sync={sync}
              describedBy={noteId}
              onTap={() => onTap(row)}
            />
            <div className="player-name roll-name">
              <strong>{person.name}</strong>
              {(position || note) && (
                <small>{[position, note].filter(Boolean).join(" · ")}</small>
              )}
              <span className="sr-only" id={noteId}>
                {exception ?? (waiting ? "To send" : "saved")}
              </span>
            </div>
            {exception ? (
              <Badge tone="warning">{exception}</Badge>
            ) : (
              <>
                {sync === "queued" && <Badge tone="neutral">To send</Badge>}
                {badge && <Badge tone={badge[1]}>{badge[0]}</Badge>}
              </>
            )}
            <Button
              variant="quiet"
              aria-label={`More for ${person.name}`}
              data-tour={at === 0 ? "gd-player" : undefined}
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
                  <Jersey number={row.person.number} />
                  <span className="player-name">
                    <strong>{row.person.name}</strong>
                    {(row.position ||
                      row.timing ||
                      marks.get(row.person.id)?.status) && (
                      <small>
                        {[
                          row.position,
                          row.timing,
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
