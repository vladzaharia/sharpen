import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { Slab } from "../../../packages/ui/src/slab";
import {
  issueWords,
  MARK_HERE_ANYWAY,
  rollSuspendedTitle,
} from "../../../src/copy";
import { Task } from "../../shell/side";
import { stamp } from "../../team/format";
import { Button, ConfirmDialog } from "../../ui";
import { ApprovedControl } from "./approval";
import { paintOf } from "./bench";
import { FindPlayer } from "./find-player";
import type { ScreenProps } from "./frame";
import { answerPhrase } from "./lineup-model";
import {
  effectiveMarks,
  lineupIds,
  MARK_WORDS,
  type Mark,
  type RollRow,
  rollGroups,
} from "./ops";
import { suspendedOf } from "./roll-bar";

type Request =
  | { kind: "all" }
  | {
      kind: "mark";
      id: string;
      status: Mark;
      settle?: boolean;
      /** Said together with others, or an Undo itself. */
      quiet?: boolean;
    };

/** One mark the server took, and what stood there before it. */
export type Receipt = {
  id: string;
  deviceAt: number;
  status: Mark;
  undo: Mark;
};
const ANSWERS = (["here", "late", "no_show", "excused"] as const).map(
  (value) => ({ value, label: MARK_WORDS[value] }),
);

/** Everybody left is here, and the roll call is done with that. */
export const allHereWords = (count: number) => `Mark ${count} here and finish`;

/** Bulk attendance only covers the lineup. A person marked separately still counts in both views. */
export function useRollRows({ game, ops, live }: ScreenProps) {
  const groups = useMemo(() => rollGroups(game), [game]);
  const expected = useMemo(() => lineupIds(groups.lineup), [groups]);
  const marks = useMemo(
    () => effectiveMarks(game.attendance, ops, game.id, expected, live),
    [game.attendance, ops, game.id, expected, live],
  );
  const statusOf = (id: string): Mark => marks.get(id)?.status ?? null;
  const missing = expected.filter((id) => !statusOf(id));
  const extras = groups.others
    .flatMap((group) => group.rows)
    .filter((row) => statusOf(row.person.id));
  const lineup = extras.length
    ? [...groups.lineup, { title: "Also marked", rows: extras }]
    : groups.lineup;
  const others = groups.others
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) => !statusOf(row.person.id)),
    }))
    .filter((group) => group.rows.length);
  const ids = lineupIds(lineup);
  const rows = [...groups.lineup, ...groups.others].flatMap(
    (group) => group.rows,
  );
  return { lineup, others, ids, rows, marks, statusOf, missing };
}

/** The page stands where it was while a sheet lies over it, and after: what takes the
    focus in there scrolls the page behind it, and another button would come under the finger. */
function useKeptPlace(open: boolean) {
  useLayoutEffect(() => {
    // Beside the page nothing lies over it, and it may be scrolled meanwhile.
    if (!open || matchMedia("(min-width: 68.75em)").matches) return;
    const top = scrollY;
    const back = () => {
      if (Math.abs(scrollY - top) > 1) scrollTo({ top, behavior: "instant" });
    };
    addEventListener("scroll", back);
    // The second press of a double tap falls on the page: it is no press of its own.
    let last = { x: -99, y: -99 };
    const press = (event: PointerEvent) => {
      last = { x: event.clientX, y: event.clientY };
    };
    const again = (event: MouseEvent) =>
      Math.hypot(event.clientX - last.x, event.clientY - last.y) <= 32;
    const second = (event: MouseEvent) => {
      if (!again(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    addEventListener("pointerdown", press, true);
    return () => {
      removeEventListener("pointerdown", press, true);
      back();
      // The focus goes back to its button a moment later, and scrolls once more. Whoever
      // scrolls or presses elsewhere is let go at once.
      const free = () => {
        clearTimeout(start);
        clearTimeout(end);
        removeEventListener("scroll", back);
        removeEventListener("wheel", free);
        removeEventListener("touchmove", free);
        removeEventListener("pointerdown", elsewhere, true);
        removeEventListener("click", second, true);
      };
      const elsewhere = (event: PointerEvent) => {
        if (!again(event)) free();
      };
      addEventListener("wheel", free, { passive: true });
      addEventListener("touchmove", free, { passive: true });
      addEventListener("pointerdown", elsewhere, true);
      // The press that closed it is still on its way.
      const start = setTimeout(() => addEventListener("click", second, true));
      const end = setTimeout(free, 350);
    };
  }, [open]);
}

export function useAttendance(props: ScreenProps) {
  const { game, send, online, step } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // Find player and the person it leads to are two steps of one side.
  const [finding, setFinding] = useState(false);
  const [sought, setSought] = useState("");
  /** The list in the side the person was opened from, for the step back. */
  const [from, setFrom] = useState<"Find player" | "Players">();
  const [pending, setPending] = useState<Request | null>(null);
  const [last, setLast] = useState<Receipt | null>(null);
  const { nowMs: now, opens } = props.time;
  const closed =
    game.status === "cancelled"
      ? "Cancelled."
      : game.status === "postponed"
        ? "Postponed."
        : now < opens * 1000
          ? `Roll call opens ${stamp(opens, Date.now() / 1000, game.timeZone)}.`
          : null;
  const confirmed = Boolean(game.rollCall.at);

  const { lineup, others, ids, rows, marks, statusOf, missing } =
    useRollRows(props);
  const rowFor = (id: string) => rows.find((row) => row.person.id === id);
  // Resolve IDs on each render, so a sheet opened before a poll uses the latest issues.
  const more = editing && rowFor(editing);
  useKeptPlace(finding || !!more);
  const edit = (row: RollRow, list?: "Find player" | "Players") => {
    setFinding(false);
    setFrom(list);
    setEditing(row.person.id);
  };
  const showFind = () => {
    setEditing(null);
    setSought("");
    setFinding(true);
  };
  const warnings = (change: Request) =>
    suspendedOf(
      game.people,
      change.kind === "all"
        ? missing
        : change.status === "here" || change.status === "late"
          ? [change.id]
          : [],
    );
  const submit = (change: Request, approved = false) => {
    if (closed) return;
    const people = warnings(change);
    const checkedSuspensions = people.map((person) => {
      const issue = person.issues.find((i) => i.kind === "suspended");
      return { personId: person.id, game: issue?.game, of: issue?.of };
    });
    if (change.kind === "all") {
      if (confirmed || !missing.length) return;
      if (!approved && people.length) return setPending(change);
      setLast(null);
      void send({
        action: "attendance-all-showed",
        gameId: game.id,
        noShow: [],
        checkedSuspensions,
      });
      return;
    }
    const { id, status, settle } = change;
    const row = rowFor(id);
    const before = statusOf(id);
    if (!row || before === status) return;
    if (
      !approved &&
      (people.length ||
        (status === "here" &&
          (row.answer === "out" || row.answer === "scratch")))
    )
      return setPending(change);
    const deviceAt = Date.now();
    setLast(change.quiet ? null : { id, deviceAt, status, undo: before });
    void send(
      {
        action: "attendance-mark",
        gameId: game.id,
        personId: id,
        status,
        expectedVersion: marks.get(id)?.version ?? null,
        deviceAt,
        ...(status === "here" || status === "late"
          ? { checkedSuspensions }
          : {}),
      },
      { settle },
    );
    return deviceAt;
  };

  const request = (
    row: RollRow,
    status: Mark,
    settle = false,
    quiet = false,
  ) => {
    setEditing(null);
    return submit({ kind: "mark", id: row.person.id, status, settle, quiet });
  };
  // A queued mark changes the disc immediately. Only the matching server row enables Undo.
  const receipt =
    last &&
    !closed &&
    marks.get(last.id)?.state === "saved" &&
    game.attendance.some(
      (row) =>
        row.personId === last.id &&
        row.deviceAt === last.deviceAt &&
        row.byId === game.viewer.discordId &&
        row.status === last.status,
    )
      ? last
      : null;
  const barred = pending ? warnings(pending) : [];
  const requested =
    pending?.kind === "mark" && pending.status === "here" && rowFor(pending.id);
  const out =
    requested && (requested.answer === "out" || requested.answer === "scratch")
      ? requested
      : null;
  // Dismiss a stale warning when a poll lifts it. Only a fresh press may mark attendance.
  useEffect(() => {
    if (closed) {
      setEditing(null);
      setFinding(false);
      setAll(false);
      setLast(null);
    }
    if (closed || (pending && !barred.length && !out)) setPending(null);
  }, [closed, pending, barred.length, out]);
  const accept = () => {
    setPending(null);
    if (pending) submit(pending, true);
  };
  const layers = !closed && (
    <>
      {more && (
        <Task
          title={more.person.name}
          paint={paintOf(props)}
          onClose={() => setEditing(null)}
          back={
            from && {
              to: from,
              onClick: () => {
                setEditing(null);
                setFinding(from === "Find player");
              },
            }
          }
        >
          <Slab
            label="Mark as"
            options={ANSWERS}
            value={statusOf(more.person.id)}
            onChange={(value) => request(more, value)}
          />
          <div className="more-actions__foot rally-roll__one">
            {step === "roll" && (
              <ApprovedControl
                game={game}
                person={more.person}
                send={send}
                disabled={!online}
              />
            )}
            <Button
              disabled={!statusOf(more.person.id)}
              onClick={() => request(more, null)}
            >
              Clear
            </Button>
          </div>
        </Task>
      )}
      {finding && !more && (
        <FindPlayer
          marks={marks}
          rows={rows}
          ids={ids}
          paint={paintOf(props)}
          text={sought}
          onText={setSought}
          onClose={() => setFinding(false)}
          onPick={(row) => {
            edit(row, "Find player");
          }}
        />
      )}
      {all && !confirmed && missing.length > 0 && (
        <ConfirmDialog
          title={`${allHereWords(missing.length)}?`}
          confirm={allHereWords(missing.length)}
          onClose={() => setAll(false)}
          onConfirm={() => {
            setAll(false);
            submit({ kind: "all" });
          }}
        >
          <p>
            {missing
              .map((id) => rowFor(id)?.person.name)
              .filter(Boolean)
              .join(", ")}
          </p>
        </ConfirmDialog>
      )}
      {barred.length > 0 ? (
        <ConfirmDialog
          title={rollSuspendedTitle(barred.map((p) => p.name))}
          confirm={
            pending?.kind === "mark" && pending.status === "late"
              ? "Mark late"
              : MARK_HERE_ANYWAY
          }
          tone="danger"
          onClose={() => setPending(null)}
          onConfirm={accept}
        >
          {barred.map((person) => {
            const line =
              issueWords(
                person.issues.find((i) => i.kind === "suspended") ?? {
                  kind: "suspended",
                },
                person.name,
              ) ?? "";
            const tail = line.split(" · ")[1] ?? line;
            return (
              <p key={person.id}>
                {barred.length === 1
                  ? tail.charAt(0).toUpperCase() + tail.slice(1)
                  : line}
              </p>
            );
          })}
        </ConfirmDialog>
      ) : out ? (
        <ConfirmDialog
          title="Here anyway?"
          confirm="Mark here"
          onClose={() => setPending(null)}
          onConfirm={accept}
        >
          <p>
            {out.person.name} answered {answerPhrase(out.answer)}.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
  return {
    now,
    closed,
    confirmed,
    marks,
    statusOf,
    missing,
    lineup,
    others,
    ids,
    rows,
    edit,
    editing,
    showFind,
    request,
    receipt,
    layers,
    showAll: () => setAll(true),
  };
}
