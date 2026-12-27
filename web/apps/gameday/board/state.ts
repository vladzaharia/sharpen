import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "../../../../packages/ui/src";
import { feel } from "../../../../packages/ui/src/feel";
import { sweaterNameAmong } from "../../../../packages/ui/src/sweater-name";
import { ALERT_NOT_SAVED } from "../../../../src/copy";
import { onIce } from "../../../../src/team/lineup-slots";
import { firstName } from "../day/words";
import type { ScreenProps } from "../frame";
import {
  answerWord,
  effectiveAnswers,
  effectiveLineup,
  effectiveMethod,
  type LineupRow,
  moveOp,
} from "../lineup-model";
import type { AnswerStatus, Person } from "../ops";
import { boardOf, movedWords, moveFor } from "./model";

const RUNS = {
  "roster-rebuild": "Lines rebuilt",
  "roster-publish": "Lineup published",
  "roster-update": "Lineup updated",
} as const;

/** The lineup as this person sees it, with what still waits on the device, and everything that changes it. */
export function useLineup(props: ScreenProps) {
  const { game, ops, online, send, sendInOrder, conflicts, time } = props;
  const [busy, setBusy] = useState(false);
  const people = useMemo(
    () => new Map(game.people.map((person) => [person.id, person])),
    [game.people],
  );
  const groups = useMemo(() => effectiveLineup(game, ops).groups, [game, ops]);
  const answers = useMemo(() => effectiveAnswers(game, ops), [game, ops]);
  const method = useMemo(() => effectiveMethod(game, ops), [game, ops]);
  const board = useMemo(() => boardOf(groups), [groups]);
  const placed = useMemo(() => {
    const map = new Map<string, LineupRow>();
    for (const { rows } of groups)
      for (const row of rows) if (row.personId) map.set(row.personId, row);
    return map;
  }, [groups]);
  const enabled = method
    ? method.lineupEnabled !== false
    : game.lineupEnabled !== false;
  const roster = enabled ? game.roster : null;
  const held = conflicts.some(
    (one) =>
      one.gameId === game.id &&
      (one.kind === "roster" || one.kind === "answer"),
  );
  const still = busy || held || Boolean(method?.queued);
  const taken = (slot: string) =>
    groups.some(({ rows }) =>
      rows.some((row) => row.slot === slot && row.personId),
    );

  const move = async (from: string, to: string) => {
    const made = moveFor(from, to, taken);
    if (!made || still || !time.lineupOpen) return;
    // By the names their sweaters wear.
    const at = (place: string) => {
      const row = groups
        .flatMap(({ rows }) => rows)
        .find(({ slot }) => slot === place);
      const name = people.get(row?.personId ?? "")?.name;
      return name
        ? sweaterNameAmong(
            name,
            game.people.map((one) => one.name),
          )
        : "";
    };
    const [name, other] = [at(made.from), at(made.to)];
    const sent = await send(moveOp(game, made.from, made.to));
    if (sent === "saved")
      toast(movedWords(name, made.to, other), "success", { scope: "lineup" });
    else if (sent === "waits")
      toast(ALERT_NOT_SAVED, "neutral", { scope: "lineup" });
  };

  const answer = async (person: Person, status: AnswerStatus, back = false) => {
    const before = answers.get(person.id);
    const sent = await send({
      action: "availability-for",
      gameId: game.id,
      personId: person.id,
      status,
      expectedVersion: before?.version ?? null,
    });
    if (sent === "unsaved") return;
    if (sent === "waits")
      return toast(ALERT_NOT_SAVED, "neutral", { scope: "lineup" });
    const was = before?.status;
    const undo =
      !back && (was === "in" || was === "maybe" || was === "out") ? was : null;
    toast(
      `${firstName(person.name)} is ${status === "maybe" ? "a maybe" : answerWord(status).toLowerCase()}`,
      "success",
      {
        scope: "lineup",
        undo: undo ? () => void latest.current(person, undo, true) : undefined,
      },
    );
  };
  // Undo is pressed renders later: it answers over what is saved then.
  const latest = useRef(answer);
  useLayoutEffect(() => {
    latest.current = answer;
  });

  const run = async (action: keyof typeof RUNS) => {
    setBusy(true);
    try {
      const result = (await sendInOrder({
        action,
        gameId: game.id,
        expectedRevision: game.roster?.revision ?? null,
      })) as { saved?: boolean } | undefined;
      if (!result?.saved) return false;
      feel("success");
      toast(
        action === "roster-rebuild" && !game.roster
          ? "Lineup built"
          : RUNS[action],
        "success",
        { scope: "lineup" },
      );
      return true;
    } catch (error) {
      toast((error as Error).message, "error", { scope: "lineup" });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const open = groups.flatMap(({ rows }) =>
    rows.filter((row) => !row.personId && onIce(row.slot)),
  );
  return {
    people,
    groups,
    board,
    answers,
    method,
    placed,
    enabled,
    roster,
    held,
    busy,
    still,
    open,
    /** Changes for everybody: online, in time, and nothing to settle first. */
    ready: online && time.lineupOpen && !still,
    movable: time.lineupOpen && !still,
    move,
    answer,
    run,
  };
}
export type LineupState = ReturnType<typeof useLineup>;
