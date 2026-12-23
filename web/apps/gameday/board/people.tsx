import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import { Chips, ListRow, Plate, RowList } from "../../../../packages/ui/src";
import { ISSUES_LABEL, issueTag, noteWords } from "../../../../src/copy";
import { onIce, sameSpot } from "../../../../src/team/lineup-slots";
import { Badge, Empty } from "../../../ui";
import { usePageChange } from "../../../use-page-search";
import { markLetter } from "../day/words";
import type { ScreenProps } from "../frame";
import { NudgeButton } from "../game-actions";
import { answerWord, type LineupRow, slotTitle } from "../lineup-model";
import { arrival, type Person } from "../ops";
import { useWaitlist, waitingCount } from "../waitlist";
import type { LineupState } from "./state";

export const CHIPS = [
  "in",
  "short",
  "maybe",
  "none",
  "out",
  "waitlist",
  "issues",
] as const;
export type Chip = (typeof CHIPS)[number];
export const chipOf = (show: unknown) => CHIPS.find((chip) => chip === show);

/** Everybody of the team with place and answer. A press opens the player. */
export function LineupPeople({
  props,
  it,
  onPerson,
  onSlot,
}: {
  props: ScreenProps;
  it: LineupState;
  onPerson: (id: string) => void;
  onSlot: (slot: string) => void;
}) {
  const { game, online, time, sendInOrder } = props;
  const { enabled, answers, placed, open, people } = it;
  const search = useSearch({ strict: false });
  const update = usePageChange();
  const [text, setText] = useState("");
  const chip = chipOf(search.show) ?? (enabled ? undefined : "in");
  const waiting = waitingCount(
    useWaitlist(game, online, chip === "waitlist").data,
  );
  const query = text.trim().toLowerCase().replace("#", "");
  const statusOf = (id: string) => answers.get(id)?.status ?? null;
  const warns = (person: Person) =>
    person.issues.some((issue) => issueTag(issue)?.tone === "warning");
  const fits = (person: Person, value?: Chip) => {
    const status = statusOf(person.id);
    if (value === "in")
      return status === "in" && (enabled || !person.suspended);
    if (value === "maybe") return status === "maybe";
    if (value === "none") return !status;
    if (value === "out")
      return (
        status === "out" ||
        status === "scratch" ||
        (!enabled && status === "in" && person.suspended)
      );
    if (value === "issues") return warns(person);
    return true;
  };
  const count = (value: Chip) =>
    value === "short"
      ? open.length
      : value === "waitlist"
        ? waiting
        : game.people.filter((person) => fits(person, value)).length;
  const was = new Map(
    (game.roster?.published?.slots ?? []).map((one) => [
      one.personId,
      one.slot,
    ]),
  );
  const row = (person: Person, at?: LineupRow, index?: number) => {
    const saved = game.answers.find((one) => one.personId === person.id);
    const status = statusOf(person.id);
    const before = was.get(person.id);
    const moved =
      it.roster?.published &&
      at &&
      onIce(at.slot) &&
      !(before && sameSpot(before, at.slot));
    const rank = it.roster?.slots.find(
      (one) => one.personId === person.id,
    )?.rankUsed;
    const tags = person.issues.flatMap((issue) => issueTag(issue) ?? []);
    return (
      <ListRow
        key={person.id}
        lead={
          <Plate
            number={person.number}
            letter={markLetter(person.mark)}
            me={
              !!person.discordId && person.discordId === game.viewer.discordId
            }
            state={
              status === "out" || status === "scratch"
                ? "out"
                : saved?.runningLateAt
                  ? "late"
                  : undefined
            }
          />
        }
        name={person.name}
        meta={
          [
            index === undefined ? null : String(index + 1),
            at && enabled ? slotTitle(at.slot) : null,
            at?.position,
            !enabled && game.fallbackGoalies?.includes(person.id)
              ? "Goalie"
              : null,
            rank && rank > 1
              ? `${rank === 2 ? "2nd" : rank === 3 ? "3rd" : `${rank}th`} choice`
              : null,
            person.discordId ? null : "No Discord",
            saved && arrival(saved),
            noteWords(saved?.note),
            moved ? "Not published" : null,
          ]
            .filter(Boolean)
            .join(", ") || undefined
        }
        badge={
          status === "maybe" ||
          (at && (status === "out" || status === "scratch")) ||
          tags.length ? (
            <>
              {(status === "maybe" ||
                (at && (status === "out" || status === "scratch"))) && (
                <Badge tone="warning">{answerWord(status)}</Badge>
              )}
              {tags.map((tag) => (
                <Badge key={tag.text} tone={tag.tone}>
                  {tag.text}
                </Badge>
              ))}
            </>
          ) : undefined
        }
        open={<button type="button" onClick={() => onPerson(person.id)} />}
      />
    );
  };
  const named = (person: Person) =>
    !query ||
    person.name.toLowerCase().includes(query) ||
    person.number === query;
  const rows = it.groups.flatMap((group) => group.rows);
  const seated = rows.flatMap((at) => {
    const person = people.get(at.personId ?? "");
    if (person)
      return named(person) && chip !== "short" && fits(person, chip)
        ? [row(person, at)]
        : [];
    return onIce(at.slot) && !query && (!chip || chip === "short")
      ? [
          <ListRow
            key={at.slot}
            lead={<Plate state="open" position={at.position ?? undefined} />}
            name={`${slotTitle(at.slot)} is open`}
            meta={at.position ?? undefined}
            open={
              time.beforeStart ? (
                <button type="button" onClick={() => onSlot(at.slot)} />
              ) : undefined
            }
          />,
        ]
      : [];
  });
  const loose = game.people.filter(
    (person) => !placed.has(person.id) && named(person),
  );
  const folded = (
    [
      ["Not placed", "in"],
      ["Maybe", "maybe"],
      ["No reply", "none"],
      ["Out", "out"],
    ] as const
  )
    .map(([title, value]) => ({
      title,
      list: loose.filter((person) => fits(person, value)),
    }))
    .filter(({ list }) => list.length);
  const flat =
    chip && chip !== "short"
      ? loose.filter((person) => fits(person, chip))
      : query
        ? loose
        : [];
  const none = !seated.length && !flat.length && (!!chip || !!query);
  return (
    <div className="rally-board__list">
      <input
        type="search"
        aria-label="Find a player"
        placeholder="Find a player"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div data-tour={open.length ? "gd-line-short" : "gd-line-in"}>
        <Chips
          label="Show"
          single
          options={(
            [
              ["in", "In"],
              enabled ? ["short", "Open"] : ["maybe", "Maybe"],
              ["none", "No reply"],
              ["out", "Out"],
              ["waitlist", "Waitlist"],
              ["issues", ISSUES_LABEL],
            ] as [Chip, string][]
          )
            .filter(([value]) => value !== "issues" || count(value))
            .map(([value, label]) => ({
              value,
              label: [label, count(value)]
                .filter((s) => s !== undefined && s !== null)
                .join(" "),
            }))}
          value={chip ? [chip] : []}
          onChange={([value]) => update({ show: value })}
        />
      </div>
      {chip === "none" && time.beforeStart && (
        <NudgeButton game={game} online={online} send={sendInOrder} />
      )}
      {none ? (
        <Empty>Nobody</Empty>
      ) : (
        (seated.length > 0 || flat.length > 0) && (
          <RowList label="Players">
            {seated}
            {flat.map((person, index) =>
              row(
                person,
                undefined,
                enabled || chip !== "in" ? undefined : index,
              ),
            )}
          </RowList>
        )
      )}
      {!chip &&
        !query &&
        folded.map(({ title, list }) => (
          <details className="rally-roll__others" key={title}>
            <summary>
              {title} {list.length}
            </summary>
            <RowList label={title}>{list.map((person) => row(person))}</RowList>
          </details>
        ))}
    </div>
  );
}
