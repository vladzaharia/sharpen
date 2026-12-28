import { useSearch } from "@tanstack/react-router";
import { ChevronRight, NotebookPen, Search } from "lucide-react";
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
import { allHereWords, type Receipt, useAttendance } from "./attendance";
import {
  BenchPage,
  lineOf,
  OneBlock,
  rollCallBy,
  ShutBlock,
  Ways,
} from "./bench";
import { useWide } from "./board/use-wide";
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
import {
  MARK_WORDS,
  type Mark,
  markPhrase,
  type RollRow,
  standsAsMade,
} from "./ops";
import {
  type Changes,
  changesSeen,
  eligibleAmong,
  inStartWindow,
  justChanged,
  rollCount,
  rollWords,
  shortBy,
  suspendedOf,
  toldOf,
} from "./roll-bar";
import { rollQueue } from "./roll-queue";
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
  const { ids, rows, statusOf, missing, request, edit, receipt } = roll;
  const [mode, setMode] = useState<Attendance>("here");
  const [begun, setBegun] = useState(false);
  const [late, setLate] = useState(false);
  /** Takes back everybody marked at once, for as long as that is offered. */
  const [together, setTogether] = useState<(() => void) | null>(null);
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
  const takeBack = ({ id, deviceAt, status, undo }: Receipt) => {
    const made = { personId: id, status, deviceAt };
    const row = rowOf(id);
    const { marks } = roll;
    if (
      row &&
      standsAsMade(
        made,
        marks.get(made.personId),
        props.game.attendance,
        props.game.viewer.discordId,
      )
    )
      request(row, undo, true, true);
  };
  const latest = useRef(takeBack);
  useLayoutEffect(() => {
    latest.current = takeBack;
  });
  const called = (id: string) =>
    sweaterNameAmong(
      rowOf(id)?.person.name ?? "",
      rows.map((row) => row.person.name),
    );
  // Every short message of the roll call has one place, and Undo takes back what it names.
  const say = (one: Receipt) => {
    setTogether(null);
    toast(
      `${called(one.id)} ${one.status ? markPhrase(one.status) : "cleared"}`,
      one.status === "here" ? "success" : "neutral",
      { scope: "roll", undo: () => latest.current(one) },
    );
  };
  const tell = useRef(say);
  useLayoutEffect(() => {
    tell.current = say;
  });
  const told = useRef<number>(undefined);
  useEffect(() => {
    if (!receipt || told.current === receipt.deviceAt) return;
    told.current = receipt.deviceAt;
    tell.current(receipt);
  }, [receipt]);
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
    // Somebody else marked him while the finger was on its way: that mark stands, and it is said.
    const now = Date.now();
    if (seen.current && justChanged(seen.current, id, now)) {
      seen.current = toldOf(seen.current, id, now);
      const theirs = attendance.find((mark) => mark.personId === id);
      feel("light", slotOf(board.current, id) ?? undefined);
      toast(
        `${called(id)} ${markPhrase(statusOf(id))}${theirs?.by ? `, by ${theirs.by}` : ""}`,
        "neutral",
        { scope: "roll" },
      );
      return;
    }
    feel("tick", slotOf(board.current, id) ?? undefined);
    setBegun(true);
    setLast(id);
    setLate(false);
    request(row, statusOf(id) === mode ? null : mode, true);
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
    const made = marked.flatMap((row): Receipt[] => {
      const deviceAt = request(row, "here", true, true);
      return deviceAt
        ? [{ id: row.person.id, deviceAt, status: "here", undo: null }]
        : [];
    });
    const undo = () => {
      setTogether(null);
      for (const one of made) latest.current(one);
    };
    // The count and the board say it, so it is only read out.
    toast(`${made.length} marked here`, "success", {
      scope: "roll",
      heard: true,
      undo,
      onClose: () => setTogether(null),
    });
    setTogether(() => undo);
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
  useClocks(
    board,
    ids.filter((id) => roll.marks.get(id)?.queued),
    "data-waits",
  );
  const places = ids.flatMap((id): BoardPlace[] => {
    const person = rowOf(id)?.person;
    return person
      ? [
          {
            id,
            name: called(id),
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
    together,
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
  const { game, send, time } = props;
  const { ids, statusOf, missing, confirmed } = roll;
  // In the place of the words, so that it moves nobody under the finger.
  const queue = rollQueue(props);
  const update = usePageChange();
  const details = useLayer("details");
  const mark = useMarking(props, roll);
  const [changing, setChanging] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const locked = confirmed && !changing;
  const total = rollWords(
    rollCount(ids.map(statusOf)),
    practice ? "came" : played ? "played" : "here",
  );
  const left = [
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
        toast(total, "success", { scope: "roll", heard: true });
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
  return (
    <>
      <div className="rally-roll__count" data-tour="gd-roll-total">
        <Poster cap={0.1} lines={[total]} />
      </div>
      <div className="rally-roll__left">
        {queue ? (
          queue
        ) : locked ? (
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
        {mark.together && !queue && (
          <Button
            variant="quiet"
            className="rally-roll__undo"
            onClick={mark.together}
          >
            Undo
          </Button>
        )}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the focus of the sweaters inside. */}
      <div
        className="rally-day__board rally-day__board--fill rally-day__grown rally-roll__board"
        data-few={fewOn(mark.places.length)}
        data-online={props.online || undefined}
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
                className="rally-roll__main rally-roll__all"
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
  const wide = useWide();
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
      {!confirmed && missing.length > 0 && (started || !wide) && (
        <div className="rally-day__menu">
          {/* At a desk the page beside the list has it. */}
          {!wide && (
            <Button onClick={roll.showAll}>
              {allHereWords(missing.length)}
            </Button>
          )}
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
      opener="List"
      side={
        <>
          <GameChanges props={props} strip />
          {ids.length > 0 && <Players props={props} roll={roll} />}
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
            sign: <NotebookPen aria-hidden />,
            name: "Wrap-up",
            tour: "gd-step-after",
            go: () => props.onStep("after"),
          }}
        >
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
