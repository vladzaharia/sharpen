import { useSearch } from "@tanstack/react-router";
import { ChevronRight, Search, Trophy } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Board,
  type BoardPlace,
  Chips,
  Climb,
  ListRow,
  move,
  Plate,
  Poster,
  RowList,
  SearchField,
  toast,
} from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { Slab } from "../../../packages/ui/src/slab";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { ALERT_NOT_SAVED, startShort } from "../../../src/copy";
import { useLayer } from "../../shell/layers";
import { DetailsPlace } from "../../shell/place";
import { plural } from "../../team/format";
import { useTourPlan } from "../../tour/context";
import { Button, ConfirmDialog, IconButton } from "../../ui";
import { usePageChange } from "../../use-page-search";
import { RallyActions } from "../device/phone";
import { clock } from "../player/shared";
import { allHereWords, useAttendance } from "./attendance";
import {
  BenchPage,
  lineOf,
  OneBlock,
  Queue,
  rollCallBy,
  ShutBlock,
  Unsent,
  Ways,
} from "./bench";
import { markLetter } from "./day/words";
import type { ScreenProps } from "./frame";
import { GameChanges } from "./game-changes";
import { goalieMissing } from "./jobs";
import {
  fewOn,
  MARKED,
  onBoard,
  onTheWay,
  onTheWayWords,
  useClocks,
} from "./marks";
import { MARK_WORDS, type Mark, type RollRow, standsAsMade } from "./ops";
import {
  type Changes,
  changesSeen,
  eligibleAmong,
  inStartWindow,
  justChanged,
  shortBy,
  suspendedOf,
} from "./roll-bar";
import { stepStarts } from "./steps";
import { RinkPanel } from "./tactics";

type Attendance = NonNullable<Mark>;
type Filter = "all" | "missing" | Attendance;
const MARKS = (["here", "late", "no_show", "excused"] as const).map(
  (value) => ({ value, label: MARK_WORDS[value] }),
);
const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["missing", "Not marked"],
  ...MARKS.map(({ value, label }): [Filter, string] => [value, label]),
];
const PRACTICE = { here: "Came" } as Partial<Record<Attendance, string>>;
type Roll = ReturnType<typeof useAttendance>;

const slotOf = (board: HTMLElement | null, id?: string) =>
  id
    ? board?.querySelector<HTMLElement>(`[data-slot="${CSS.escape(id)}"]`)
    : null;

/** Everybody as a number: a press gives him the mark chosen under the board. */
export function useMarking(props: ScreenProps, roll: Roll) {
  const { ids, rows, statusOf, missing, request, edit } = roll;
  const [mode, setMode] = useState<Attendance>("here");
  const [begun, setBegun] = useState(false);
  const [late, setLate] = useState(false);
  const board = useRef<HTMLDivElement>(null);
  const rowOf = (id: string) => rows.find((row) => row.person.id === id);
  const seen = useRef<Changes | null>(null);
  const { attendance, viewer } = props.game;
  useLayoutEffect(() => {
    seen.current = changesSeen(
      seen.current,
      attendance,
      viewer.discordId,
      Date.now(),
    );
  }, [attendance, viewer.discordId]);
  // After a mark it is the turn of the next one along, and from the last the first again.
  const [last, setLast] = useState<string>();
  const from = last ? ids.indexOf(last) + 1 : 0;
  const next = [...ids.slice(from), ...ids.slice(0, from)].find((id) =>
    missing.includes(id),
  );
  // Read when Undo is pressed, which is renders after the toast was made.
  const takeBack = (row: RollRow, deviceAt: number) => {
    const made = { personId: row.person.id, status: "here" as const, deviceAt };
    const { marks } = roll;
    if (
      standsAsMade(
        made,
        marks.get(made.personId),
        props.game.attendance,
        props.game.viewer.discordId,
      )
    )
      request(row, null, true);
  };
  const latest = useRef(takeBack);
  useLayoutEffect(() => {
    latest.current = takeBack;
  });
  useLayoutEffect(() => {
    const slot = begun ? slotOf(board.current, next) : null;
    slot?.setAttribute("data-next", "");
    return () => {
      slot?.removeAttribute("data-next");
    };
  }, [begun, next]);
  const press = (id: string, locked = false) => {
    const row = rowOf(id);
    if (!row) return;
    if (locked) return edit(row);
    if (justChanged(seen.current, id, Date.now())) return;
    feel("tick", slotOf(board.current, id) ?? undefined);
    setBegun(true);
    setLast(id);
    setLate(false);
    request(row, statusOf(id) === mode ? null : mode, true);
    if (mode !== "here") setMode("here");
  };
  // Those who said no or may not play are asked about one by one.
  const plain = missing.flatMap((id): RollRow[] => {
    const row = rowOf(id);
    return row &&
      row.answer !== "out" &&
      row.answer !== "scratch" &&
      !suspendedOf(props.game.people, [id]).length
      ? [row]
      : [];
  });
  const all = () => {
    const marked = plain;
    feel("light");
    setBegun(true);
    setLate(false);
    const made = marked.flatMap((row) => {
      const deviceAt = request(row, "here", true);
      return deviceAt ? [{ row, deviceAt }] : [];
    });
    toast(`${marked.length} marked here`, "success", {
      scope: "roll",
      undo: () => {
        for (const { row, deviceAt } of made) latest.current(row, deviceAt);
      },
    });
  };
  const stop = () => {
    setLate(true);
    setBegun(true);
    const slot = slotOf(board.current, next);
    slot?.focus({ preventScroll: true });
    if (slot) move(slot, [{ scale: 1.12 }, { scale: 1 }]);
    feel("failure");
  };
  const coming = onTheWay(rows, missing);
  useClocks(
    board,
    coming.map(({ id }) => id),
  );
  const places = ids.flatMap((id): BoardPlace[] => {
    const person = rowOf(id)?.person;
    return person
      ? [
          {
            id,
            name: sweaterNameAmong(
              person.name,
              rows.map((row) => row.person.name),
            ),
            number: person.number,
            letter: markLetter(person.mark),
            ...onBoard(
              statusOf(id),
              coming.find((one) => one.id === id),
            ),
          },
        ]
      : [];
  });
  return {
    board,
    places,
    press,
    plain: plain.length,
    all,
    stop,
    mode,
    setMode,
    begun,
    coming,
    tooEarly: late && Boolean(next),
  };
}

/** The board, what is left of it, the marks and the way on: one block for the bench and for after. */
export function RollMarks({
  props,
  roll,
  practice = false,
  played = false,
  onDone,
  onFind,
  short = 0,
}: {
  props: ScreenProps;
  roll: Roll;
  practice?: boolean;
  /** The game is over: who was here has played. */
  played?: boolean;
  onDone?: () => void;
  onFind: () => void;
  /** How many more players the game needs before it can start. */
  short?: number;
}) {
  const { game, send, ops, time } = props;
  const { ids, statusOf, missing, confirmed, marks, receipt } = roll;
  const update = usePageChange();
  const details = useLayer("details");
  const mark = useMarking(props, roll);
  const [changing, setChanging] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const locked = confirmed && !changing;
  const count = (status: Attendance) =>
    ids.filter((id) => statusOf(id) === status).length;
  const here = count("here") + count("late");
  const late = count("late");
  const total = `${here} of ${ids.length} ${practice ? "came" : played ? "played" : "here"}`;
  const left = [
    late && `${late} late`,
    missing.length && `${missing.length} to mark`,
    onTheWayWords(mark.coming),
    !mark.begun && time.beforeStart && !practice && goalieMissing(game)
      ? "no goalie"
      : null,
    short && startShort(short),
  ].filter(Boolean);
  const words = mark.tooEarly
    ? `Mark everyone first, ${missing.length} to mark`
    : locked
      ? null
      : left.join(", ").replace(/^n/, "N");
  const done = async () => {
    if (missing.length) return mark.stop();
    if (confirmed) {
      setChanging(false);
      onDone?.();
      return;
    }
    setConfirming(true);
    try {
      const sent = await send({
        action: "attendance-confirm",
        gameId: game.id,
      });
      if (sent === "unsaved") return;
      if (sent === "waits")
        toast(ALERT_NOT_SAVED, "neutral", { scope: "roll" });
      else {
        feel("success");
        toast(total, "success", { scope: "roll" });
      }
      onDone?.();
    } finally {
      setConfirming(false);
    }
  };
  const list = () => {
    update({ attendance: missing.length ? "missing" : undefined }, true);
    if (!matchMedia("(min-width: 68.75em)").matches) details.show();
  };
  const waiting = ops.length
    ? ids.filter((id) => marks.get(id)?.queued).length
    : 0;
  return (
    <>
      <div className="rally-roll__count" data-tour="gd-roll-total">
        <Poster cap={0.1} lines={[total]} />
      </div>
      <div className="rally-roll__left">
        {locked ? (
          <button type="button" className="rally-day__rest" onClick={list}>
            <span>
              {rollCallBy(game.rollCall.by)}
              {game.rollCall.at && (
                <>
                  {", "}
                  {clock(game.rollCall.at, game.timeZone)}
                </>
              )}
            </span>
            <ChevronRight aria-hidden />
          </button>
        ) : words ? (
          <button
            type="button"
            className="rally-day__rest"
            data-tour="gd-roll-left"
            onClick={list}
          >
            <span role={mark.tooEarly ? "alert" : undefined}>{words}</span>
            <ChevronRight aria-hidden />
          </button>
        ) : (
          <Climb as="p">Everyone is marked</Climb>
        )}
        {receipt && (
          <output className="rally-roll__saved">
            <span>{receipt.text}</span>
            {receipt.action}
          </output>
        )}
        <Unsent count={waiting} online={props.online} />
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the focus of the sweaters inside. */}
      <div
        className="rally-day__board rally-day__board--fill rally-day__grown rally-roll__board"
        data-few={fewOn(mark.places.length)}
        ref={mark.board}
        // A focus does not scroll a sweater that is only partly in sight.
        onFocus={({ target }) => {
          if (target.matches(":focus-visible"))
            target.scrollIntoView({ block: "nearest" });
        }}
      >
        <Board
          size="big"
          label={practice ? "Who came" : "Roll call"}
          lines={[{ places: mark.places }]}
          onPress={(id) => mark.press(id, locked)}
        />
      </div>
      <div className="rally-roll__foot rally-roll__foot--marks">
        {!locked && (
          <div data-tour="gd-roll-status" className="rally-roll__marks">
            <Slab
              label="Mark as"
              options={MARKS.map((option) => ({
                ...option,
                label: (practice && PRACTICE[option.value]) || option.label,
              }))}
              value={mark.mode}
              onChange={mark.setMode}
            />
          </div>
        )}
        <div className="rally-roll__row">
          <IconButton
            label="Find player"
            variant="secondary"
            data-tour="gd-player"
            onClick={onFind}
          >
            <Search aria-hidden />
          </IconButton>
          {locked ? (
            <Button
              className="rally-roll__main"
              onClick={() => setChanging(true)}
            >
              Change roll call
            </Button>
          ) : (
            <>
              {/* Its place stays when there is nobody left to mark, so that Done
                  never comes under the finger that pressed here. */}
              <Button
                className="rally-roll__main"
                data-gone={!mark.plain || undefined}
                disabled={!mark.plain}
                aria-hidden={!mark.plain || undefined}
                onClick={mark.all}
              >
                Mark {mark.plain || ids.length} {practice ? "came" : "here"}
              </Button>
              <Button
                variant="primary"
                className="rally-roll__main"
                disabled={confirming}
                onClick={() => void done()}
              >
                Done
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Everybody by name, for whoever is easier found in a list. */
export function Players({ props, roll }: { props: ScreenProps; roll: Roll }) {
  const { game, online } = props;
  const { lineup, others, ids, statusOf, marks, missing, confirmed } = roll;
  const search = useSearch({ strict: false });
  const update = usePageChange();
  const [text, setText] = useState("");
  const [confirm, setConfirm] = useState(false);
  const query = text.trim().toLowerCase();
  const filter = FILTERS.find(([id]) => id === search.attendance)?.[0] ?? "all";
  const count = (value: Filter) =>
    value === "all"
      ? ids.length
      : value === "missing"
        ? missing.length
        : ids.filter((id) => statusOf(id) === value).length;
  const fits = ({ person }: RollRow) => {
    const status = statusOf(person.id);
    return (
      (query
        ? person.name.toLowerCase().includes(query) ||
          person.number === query.replace("#", "")
        : true) &&
      (filter === "all" || (filter === "missing" ? !status : status === filter))
    );
  };
  const line = (row: RollRow, title: string) => {
    const { person } = row;
    const state = marks.get(person.id);
    const status = state?.status ?? null;
    const saved = game.attendance.find((item) => item.personId === person.id);
    const note =
      state?.state === "conflict"
        ? "Changed"
        : state?.state === "held"
          ? "Couldn’t save"
          : state?.queued
            ? online
              ? "Sending"
              : "Waits for a signal"
            : status && saved?.by && saved.byId !== game.viewer.discordId
              ? `Marked by ${saved.by}`
              : null;
    return (
      <ListRow
        key={person.id}
        item={person.id}
        id={`roll-${person.id}`}
        lead={
          <Plate
            number={person.number}
            letter={markLetter(person.mark)}
            state={MARKED[status ?? "none"]}
          />
        }
        name={person.name}
        meta={[title, !status || status === "late" ? row.timing : null, note]
          .filter(Boolean)
          .join(", ")}
        action={
          <Button
            aria-label={`${status ? MARK_WORDS[status] : "Mark"}, ${person.name}`}
            aria-current={roll.editing === person.id || undefined}
            data-tour="gd-player"
            onClick={() => roll.edit(row, "Players")}
          >
            {status ? MARK_WORDS[status] : "Mark"}
          </Button>
        }
      />
    );
  };
  const shown = lineup.flatMap((group) =>
    group.rows.filter(fits).map((row) => line(row, group.title)),
  );
  const rest = others.flatMap((group) =>
    group.rows
      .filter((row) => filter === "all" && fits(row))
      .map((row) => line(row, group.title)),
  );
  const started = roll.now >= game.startsAt * 1000;
  return (
    <>
      <SearchField
        label="Name or number"
        hideLabel
        placeholder="Name or number"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div data-tour="gd-roll-filter">
        <Chips
          label="Show"
          single
          options={FILTERS.filter(
            ([value]) => value === "all" || value === filter || count(value),
          ).map(([value, label]) => ({
            value,
            label,
            count: count(value),
          }))}
          value={[filter]}
          onChange={([value]) =>
            update(
              { attendance: !value || value === "all" ? undefined : value },
              true,
            )
          }
        />
      </div>
      {shown.length > 0 ? (
        <RowList label="Players" cells={{ lead: true, action: true }}>
          {shown}
        </RowList>
      ) : (
        <p className="rally-roll__none">
          {query
            ? "No players match"
            : filter === "missing"
              ? "Everyone is marked"
              : filter === "here"
                ? "Nobody here yet"
                : filter === "late"
                  ? "Nobody late"
                  : "Nobody"}
        </p>
      )}
      {!confirmed && missing.length > 0 && (
        <div className="rally-day__menu">
          <Button onClick={roll.showAll}>{allHereWords(missing.length)}</Button>
          {started && (
            <Button onClick={() => setConfirm(true)}>
              Mark {plural(missing.length, "no-show")}
            </Button>
          )}
        </div>
      )}
      {rest.length > 0 && (
        <details className="rally-roll__others">
          <summary>Not expected {rest.length}</summary>
          <RowList label="Not expected" cells={{ lead: true, action: true }}>
            {rest}
          </RowList>
        </details>
      )}
      {confirm && missing.length > 0 && !confirmed && (
        <ConfirmDialog
          title={`Mark ${plural(missing.length, "no-show")}?`}
          confirm={missing.length === 1 ? "Mark no-show" : "Mark no-shows"}
          tone="danger"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            for (const id of missing)
              void props.send({
                action: "attendance-mark",
                gameId: game.id,
                personId: id,
                status: "no_show",
                expectedVersion: marks.get(id)?.version ?? null,
                deviceAt: Date.now(),
              });
            void props.send({ action: "attendance-confirm", gameId: game.id });
          }}
        >
          <p>
            {missing
              .map((id) => {
                const row = roll.rows.find((item) => item.person.id === id);
                return row?.timing
                  ? `${row.person.name} (${row.timing.toLowerCase()})`
                  : row?.person.name;
              })
              .filter(Boolean)
              .join(", ")}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** Roll call: a number is one tap, then done. */
export function RollCall(props: ScreenProps) {
  const { game, online } = props;
  const roll = useAttendance(props);
  const { closed, confirmed, ids, statusOf, missing, now } = roll;
  const { showFind } = roll;
  const opening = useRef(showFind);
  useLayoutEffect(() => {
    opening.current = showFind;
  });
  const page = useRef<HTMLDivElement>(null);
  // Opened at one player: his number under the finger.
  useEffect(() => {
    const { hash } = window.location;
    if (hash.startsWith("#roll-"))
      slotOf(page.current, decodeURIComponent(hash.slice(6)))?.focus();
  }, []);
  useEffect(() => {
    if (closed) return;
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
      opening.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [closed]);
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
    !props.ops.length
      ? missing[0]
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
  if (closed)
    return (
      <BenchPage props={props} title="Roll call" paint="steel" full>
        <ShutBlock props={props} name="Roll call" opens={props.time.opens} />
      </BenchPage>
    );
  return (
    <BenchPage
      props={props}
      title="Roll call"
      paint="snow"
      sideTitle="Players"
      side={
        <>
          {ids.length > 0 && <Players props={props} roll={roll} />}
          <GameChanges props={props} />
          {game.roster && <RinkPanel props={props} />}
          {online && <RallyActions game={game} rollCall />}
        </>
      }
      layers={roll.layers}
    >
      <div ref={page} className="rally-roll__page">
        <OneBlock
          id="roll"
          heading="Roll call"
          paint="snow"
          opened={lineOf(props)}
          next={{
            sign: <Trophy aria-hidden />,
            name: "Wrap-up",
            tour: "gd-step-after",
            go: () => props.onStep("after"),
          }}
        >
          <Queue props={props} />
          {ids.length ? (
            <RollMarks
              props={props}
              roll={roll}
              short={toStart}
              onFind={showFind}
            />
          ) : (
            <>
              <Poster
                cap={0.1}
                lines={
                  game.lineupEnabled === false
                    ? ["Nobody", "is in"]
                    : ["No lineup"]
                }
              />
              <div className="rally-roll__foot">
                <div className="rally-roll__row">
                  {/* Whoever came can be marked without a lineup. */}
                  <IconButton
                    label="Find player"
                    variant="secondary"
                    data-tour="gd-player"
                    onClick={showFind}
                  >
                    <Search aria-hidden />
                  </IconButton>
                </div>
              </div>
            </>
          )}
          <Ways props={props} tabs={["lineup"]}>
            <DetailsPlace />
          </Ways>
        </OneBlock>
      </div>
    </BenchPage>
  );
}
