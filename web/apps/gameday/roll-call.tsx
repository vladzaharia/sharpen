import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { rinkPositionForSlot, useChangeMotion } from "../../brand";
import { plural } from "../../team/format";
import { useTourPlan } from "../../tour/context";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  IconButton,
  Sheet,
} from "../../ui";
import { usePageChange } from "../../use-page-search";
import { RallyActions } from "../device/phone";
import { useAttendance } from "./attendance";
import { type DockLine, DockStatus } from "./dock";
import { GameFrame, type ScreenProps } from "./frame";
import { useGameActions } from "./game-actions";
import { GameChanges } from "./game-changes";
import { gameLink } from "./game-links";
import {
  type effectiveMarks,
  type Game,
  MARK_BADGE,
  type Mark,
  markWord,
  nextMark,
  type RollRow,
  type RowState,
} from "./ops";
import { Jersey } from "./parts";
import { ConflictReview } from "./review";
import {
  eligibleAmong,
  inStartWindow,
  publishShort,
  shortBy,
} from "./roll-bar";
import { RollDisc } from "./roll-disc";
import { stepStarts } from "./steps";
import { RinkPanel } from "./tactics";

type Filter = "all" | "missing" | "here" | "late";
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["missing", "Not marked"],
  ["here", "Here"],
  ["late", "Late"],
];

/** Roll call: who is here, one tap each, then confirm. */
export function RollCall(props: ScreenProps) {
  const { game, guild, online, send, sendInOrder, change } = props;
  const search = useSearch({ strict: false });
  const [review, setReview] = useState(false);
  const update = usePageChange();
  const filter =
    FILTERS.find(
      ([id]) => id === search.attendance && (!props.home || id !== "late"),
    )?.[0] ?? "all";
  // Opened at one player: his row in sight and his mark under the finger.
  useEffect(() => {
    const { hash } = window.location;
    const row =
      hash.startsWith("#roll-") && document.getElementById(hash.slice(1));
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    row.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  const [find, setFind] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const {
    lineup,
    others,
    ids,
    rows,
    marks,
    statusOf,
    missing,
    closed,
    confirmed,
    now,
    request,
    edit,
    receipt,
    layers: attendance,
    showAll,
  } = useAttendance(props);
  useEffect(() => {
    if (closed) {
      setFind(false);
      setConfirm(false);
      return;
    }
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
  }, [closed]);
  const count = (status: Mark) =>
    ids.filter((id) => statusOf(id) === status).length;
  const first = lineup
    .flatMap((group) => group.rows)
    .find((row) => !statusOf(row.person.id));
  const started = now >= game.startsAt * 1000;
  const here = eligibleAmong(
    game.people,
    ids.filter((id) => ["here", "late"].includes(statusOf(id) ?? "")),
  );
  const toStart =
    closed || confirmed
      ? 0
      : shortBy(
          here,
          game.startMinimum ?? null,
          inStartWindow(game.startsAt, now),
        );
  useEffect(() => {
    publishShort(toStart);
    return () => publishShort(0);
  }, [toStart]);
  const gameActions = useGameActions({ game, guild, sendInOrder, online });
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

      rows: group.rows.filter(visible),
    }))
    .filter((group) => group.rows.length);

  const arrival =
    !closed &&
    !confirmed &&
    online &&
    game.status === "scheduled" &&
    game.kind !== "practice" &&
    !game.result &&
    now < stepStarts(game).after * 1000 &&
    !props.held &&
    !props.conflicts.length &&
    !props.ops.length &&
    first &&
    visible(first)
      ? first.person.id
      : undefined;
  useTourPlan(
    "rallyRoll",
    arrival
      ? {
          subject: `${game.id}:${arrival}`,
          offer: false,
          steps: ["gd-roll-total", "gd-roll-filter", "gd-roll-status"],
        }
      : { steps: [] },
  );

  const rowProps: RowProps = {
    arrival,
    marks,
    game,
    online,
    viewer: game.viewer?.discordId ?? null,
    onTap: tap,
    onHere: (row) => request(row, "here", true),
    onMore: edit,
  };
  const status: DockLine | undefined =
    receipt ??
    (ids.length > 0 && confirmed
      ? {
          text: `Confirmed${game.rollCall.by ? ` by ${game.rollCall.by}` : ""}`,
        }
      : ids.length > 0 && first
        ? {
            text: `Next ${first.person.number ? `#${first.person.number} ` : ""}${first.person.name}`,
          }
        : undefined);
  const actions = (
    <>
      {!closed && !confirmed && started && missing.length > 0 && (
        <Button variant="primary" onClick={() => setConfirm(true)}>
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
      {attendance}
      {find && (
        <FindPlayer
          marks={marks}
          rows={rows}
          onClose={() => setFind(false)}
          onPick={(row) => {
            setFind(false);
            edit(row);
          }}
        />
      )}
      {confirm && missing.length > 0 && !confirmed && (
        <ConfirmDialog
          title={`Mark ${plural(missing.length, "no-show")}`}
          confirm="Confirm no-show"
          tone="danger"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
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
                const row = rows.find((row) => row.person.id === id);
                const name = row?.person.name;
                const note = row?.timing;
                return name && note ? `${name} (${note.toLowerCase()})` : name;
              })
              .filter(Boolean)
              .join(", ")}
          </p>
        </ConfirmDialog>
      )}
    </>
  );

  const present = count("here");
  const countRef = useChangeMotion<HTMLSpanElement>(present, "count");
  const finder = !closed && (
    <IconButton
      label="Find player"
      variant="quiet"
      onClick={() => setFind(true)}
    >
      <Search size={20} aria-hidden />
    </IconButton>
  );
  const list = (
    <div className="gd-roll">
      <header
        className="gd-title gd-roll-head"
        data-board={props.home ? "" : undefined}
        data-tour={props.home ? "gd-who" : undefined}
      >
        <h2>
          {props.home ? (
            <Link
              aria-label="Open roll call"
              {...gameLink(search, guild, game, "roll", false)}
            >
              Roll call <ArrowUpRight size={18} aria-hidden />
            </Link>
          ) : (
            "Attendance"
          )}
        </h2>
        <span ref={countRef} data-tour={arrival ? "gd-roll-total" : undefined}>
          {present} of {ids.length} here
        </span>
        {props.home && (
          <DockStatus
            home
            sync={{ ...props, onReview: () => setReview(true) }}
            status={status}
          />
        )}
      </header>
      {online && !props.home && <RallyActions game={game} rollCall />}
      <div className="gd-roll-tools">
        <fieldset
          className="filter-chips gd-roll-filters"
          data-board={props.home || undefined}
        >
          <legend className="sr-only">Show</legend>
          <div className="segmented">
            {FILTERS.filter(([value]) => !props.home || value !== "late").map(
              ([value, label]) => (
                <Button
                  key={value}
                  variant="secondary"
                  data-tour={
                    arrival && value === "missing"
                      ? "gd-roll-filter"
                      : undefined
                  }
                  aria-pressed={filter === value}
                  onClick={() =>
                    update({ attendance: value === "all" ? undefined : value })
                  }
                >
                  {props.home && value === "missing" ? "Expected" : label}{" "}
                  {!props.home && (
                    <b>
                      {value === "missing"
                        ? missing.length
                        : value === "all"
                          ? ids.length
                          : count(value)}
                    </b>
                  )}
                </Button>
              ),
            )}
          </div>
        </fieldset>
        {finder}
      </div>
      {ids.length === 0 ? (
        <Empty
          action={
            !props.home && (
              <Link className="button button--secondary" {...change}>
                Change game
              </Link>
            )
          }
        >
          {game.lineupEnabled === false
            ? "Nobody is in yet."
            : "No lineup for this game."}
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
              <Rows rows={group.rows} group={group.title} {...rowProps} />
            </section>
          ))}
          {filter === "all" &&
            others.map((group) => (
              <details className="player-section" key={group.title}>
                <summary className="player-group">
                  {group.title} · {group.rows.length}
                </summary>
                <Rows rows={group.rows} group={group.title} {...rowProps} />
              </details>
            ))}
        </div>
      )}
    </div>
  );
  if (props.home)
    return (
      <>
        {closed ? <Empty>{closed}</Empty> : list}
        {!closed && actions}
        {layers}
        {review && props.conflicts.length > 0 && (
          <ConflictReview
            game={game}
            conflicts={props.conflicts}
            resolve={props.resolve}
            onClose={() => setReview(false)}
          />
        )}
      </>
    );
  return (
    <GameFrame
      props={props}
      status={closed ? undefined : status}
      actions={actions}
      priority={!closed && <GameChanges props={props} />}
      aside={!closed && game.roster && <RinkPanel props={props} />}
      options={
        !closed && (
          <Button
            disabled={confirmed || missing.length === 0}
            onClick={showAll}
          >
            All showed
          </Button>
        )
      }
      layers={closed ? gameActions.layers : layers}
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
          {closed}
        </Empty>
      ) : (
        list
      )}
    </GameFrame>
  );
}

type RowProps = {
  arrival?: string;
  marks: Map<string, RowState>;
  game: Game;
  online: boolean;
  viewer: string | null;
  onTap: (row: RollRow) => void;
  onHere: (row: RollRow) => void;
  onMore: (row: RollRow) => void;
};

/** True when every row of a group has the same position, which its heading already says. */
export const samePosition = (rows: { position: string | null }[]) =>
  rows.every((row) => row.position === rows[0]?.position);

function Rows({
  arrival,
  rows,
  group,
  marks,
  game,
  viewer,
  onTap,
  onHere,
  onMore,
}: RowProps & { rows: RollRow[]; group: string }) {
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
        const timing = row.timing && (!status || status === "late");
        const note =
          !timing &&
          !waiting &&
          saved?.by &&
          status &&
          !exception &&
          saved.byId !== viewer
            ? `Marked by ${saved.by}`
            : undefined;
        const slot = game.roster?.slots.find(
          (slot) => slot.personId === person.id,
        )?.slot;
        const place = slot && rinkPositionForSlot(slot);
        const position =
          place && place !== "G"
            ? {
                LW: "Left wing",
                C: "Center",
                RW: "Right wing",
                LD: "Left defense",
                RD: "Right defense",
              }[place]
            : null;
        const noteId = `note-${person.id}`;
        return (
          <li
            key={person.id}
            id={`roll-${person.id}`}
            className={`player-row roll-row player-row--${status ?? (row.runningLateAt ? "running" : "none")}${waiting ? " is-queued" : ""}${exception ? " is-exception" : ""}`}
          >
            <RollDisc
              arrival={arrival === person.id}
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
              <small>
                {[group, position, note].filter(Boolean).join(" · ")}
              </small>

              <span className="sr-only" id={noteId}>
                {exception ?? (waiting ? "To send" : "saved")}
              </span>
            </div>
            {row.timing && (
              <span
                className="gd-late"
                data-marked={!timing || undefined}
                aria-hidden={!timing}
              >
                {row.timing}
              </span>
            )}
            <div className="gd-mark">
              {exception ? (
                <Badge tone="warning">{exception}</Badge>
              ) : (
                <>
                  {sync === "queued" && <Badge tone="neutral">To send</Badge>}
                  {badge && <Badge tone={badge[1]}>{badge[0]}</Badge>}
                  {status === "here" && <span>Here</span>}
                  {!status && (
                    <Button
                      aria-label={`Mark here for ${person.name}`}
                      onClick={(event) => {
                        if (event.currentTarget.matches(":focus-visible"))
                          event.currentTarget
                            .closest("li")
                            ?.querySelector<HTMLButtonElement>(".roll-disc")
                            ?.focus({ preventScroll: true });
                        onHere(row);
                      }}
                    >
                      Mark here
                    </Button>
                  )}
                </>
              )}
            </div>
            <Button
              variant="quiet"
              className="gd-row-more"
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
