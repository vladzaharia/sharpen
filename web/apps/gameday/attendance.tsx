import { useEffect, useMemo, useState } from "react";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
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
import type { DockLine } from "./dock";
import { FindPlayer } from "./find-player";
import type { ScreenProps } from "./frame";
import { answerPhrase } from "./lineup-model";
import {
  effectiveMarks,
  lineupIds,
  MARK_WORDS,
  type Mark,
  markPhrase,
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
      undo?: boolean;
    };

type Receipt = {
  id: string;
  deviceAt: number;
  status: Mark;
  undo: Mark;
};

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
    setLast(change.undo ? null : { id, deviceAt, status, undo: before });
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

  const request = (row: RollRow, status: Mark, settle = false) => {
    setEditing(null);
    return submit({ kind: "mark", id: row.person.id, status, settle });
  };
  // A queued mark changes the disc immediately. Only the matching server row enables Undo.
  const saved =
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
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setLast(null), 6000);
    return () => clearTimeout(timer);
  }, [saved]);
  const person = saved && rowFor(saved.id)?.person;
  const receipt: DockLine | undefined =
    saved && person
      ? {
          now: true,
          text: `${sweaterNameAmong(
            person.name,
            rows.map((row) => row.person.name),
          )} ${saved.status ? markPhrase(saved.status) : "cleared"}`,
          action: (
            <Button
              variant="quiet"
              onClick={() => {
                setLast(null);
                submit({
                  kind: "mark",
                  id: saved.id,
                  status: saved.undo,
                  undo: true,
                });
              }}
            >
              Undo
            </Button>
          ),
        }
      : undefined;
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
          <div className="more-actions more-actions--row">
            {(["here", "late", "no_show", "excused"] as const).map((value) => (
              <Button
                key={value}
                variant={
                  statusOf(more.person.id) === value ? "primary" : "secondary"
                }
                onClick={() => request(more, value)}
              >
                {MARK_WORDS[value]}
              </Button>
            ))}
          </div>
          <div className="more-actions__foot">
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
