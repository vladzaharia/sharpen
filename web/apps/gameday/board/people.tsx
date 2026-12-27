import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import {
  Chips,
  Group,
  ListRow,
  Plate,
  RowList,
  SearchField,
} from "../../../../packages/ui/src";
import {
  ISSUES_LABEL,
  issueTag,
  NO_REPLY,
  noteWords,
} from "../../../../src/copy";
import { onIce, sameSpot } from "../../../../src/team/lineup-slots";
import { Badge, Empty } from "../../../ui";
import { usePageChange } from "../../../use-page-search";
import { markLetter } from "../day/words";
import type { ScreenProps } from "../frame";
import { ListNudge, nudgeTargets } from "../game-actions";
import { answerWord, type LineupRow, slotTitle } from "../lineup-model";
import { arrival, MARK_BADGE, type Person } from "../ops";
import { rollCount, rollWords } from "../roll-bar";
import { useWaitlist, waitingCount } from "../waitlist";
import { boardOf, spotName } from "./model";
import { standOf } from "./stand";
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
  const { game, online, time } = props;
  const { enabled, answers, placed, open, people } = it;
  const search = useSearch({ strict: false });
  const update = usePageChange();
  const [text, setText] = useState("");
  const chip = chipOf(search.show) ?? (enabled ? undefined : "in");
  // The answers say how many wait until the list itself is read.
  const waiting =
    waitingCount(useWaitlist(game, online, chip === "waitlist").data) ??
    game.answers.filter((answer) => answer.waiting).length;
  const query = text.trim().toLowerCase().replace("#", "");
  const statusOf = (id: string) => answers.get(id)?.status ?? null;
  const markOf = (id: string) =>
    game.attendance.find(({ personId }) => personId === id)?.status ?? null;
  const warns = (person: Person) =>
    person.issues.some((issue) => issueTag(issue)?.tone === "warning");
  const fits = (person: Person, value?: Chip) => {
    const status = statusOf(person.id);
    // With lineups off, a player on the waitlist is listed there, not as in.
    if (value === "in")
      return (
        status === "in" &&
        (enabled || (!person.suspended && !answers.get(person.id)?.waiting))
      );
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
  const board = boardOf(it.groups);
  const places = new Map(
    [...board.lines.flatMap(({ spots }) => spots), ...board.goalies].map(
      (spot) => [spot.slot, spotName(spot)],
    ),
  );
  const row = (person: Person, at?: LineupRow, index?: number) => {
    const saved = game.answers.find((one) => one.personId === person.id);
    const status = statusOf(person.id);
    const mark = markOf(person.id);
    const said =
      !mark &&
      (status === "maybe" ||
        (at && (status === "out" || status === "scratch")));
    const missed = mark && mark !== "here" ? MARK_BADGE[mark] : null;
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
        item={person.id}
        lead={
          <Plate
            number={person.number}
            name={person.name}
            letter={markLetter(person.mark)}
            me={
              !!person.discordId && person.discordId === game.viewer.discordId
            }
            state={
              mark
                ? standOf(game, person.id).state
                : status === "out" || status === "scratch"
                  ? "out"
                  : standOf(game, person.id).state
            }
          />
        }
        name={
          index === undefined ? person.name : `${index + 1}. ${person.name}`
        }
        meta={
          [
            status || at ? null : NO_REPLY,
            at && !board.numbered ? null : at?.position,
            !enabled && game.fallbackGoalies?.includes(person.id)
              ? "Goalie"
              : null,
            rank && rank > 1
              ? `${rank === 2 ? "2nd" : rank === 3 ? "3rd" : `${rank}th`} choice`
              : null,
            person.discordId ? null : "No Discord",
            noteWords(saved?.note),
            moved ? "Not published" : null,
          ]
            .filter(Boolean)
            .join(", ") || undefined
        }
        badge={
          said || missed || tags.length ? (
            <>
              {said && <Badge tone="warning">{answerWord(status)}</Badge>}
              {missed && <Badge tone={missed[1]}>{missed[0]}</Badge>}
              {tags.map((tag) => (
                <Badge key={tag.text} tone={tag.tone}>
                  {tag.text}
                </Badge>
              ))}
            </>
          ) : undefined
        }
        fact={
          (saved && arrival(saved)) ||
          (at && enabled
            ? (places.get(at.slot) ?? slotTitle(at.slot))
            : undefined)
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
    return [];
  });
  const gaps =
    query || (chip && chip !== "short")
      ? []
      : rows
          .filter((at) => onIce(at.slot) && !people.has(at.personId ?? ""))
          .map((at) => (
            <ListRow
              key={at.slot}
              item={at.slot}
              lead={<Plate state="open" position={at.position ?? undefined} />}
              name={`${places.get(at.slot) ?? slotTitle(at.slot)} is open`}
              open={
                time.beforeStart ? (
                  <button type="button" onClick={() => onSlot(at.slot)} />
                ) : undefined
              }
            />
          ));
  const loose = game.people.filter(
    (person) => !placed.has(person.id) && named(person),
  );
  const folded = (
    [
      ["Not placed", "in"],
      ["Maybe", "maybe"],
      ["Out", "out"],
    ] as const
  )
    .map(([title, value]) => ({
      title,
      list: loose.filter((person) => fits(person, value)),
    }))
    .filter(({ title, list }) =>
      it.roster || title !== "Not placed" ? list.length : false,
    );
  const flat =
    chip && chip !== "short"
      ? loose.filter((person) => fits(person, chip))
      : query
        ? loose
        : [];
  const none =
    !gaps.length && !seated.length && !flat.length && (!!chip || !!query);
  const coming = count("in") ?? 0;
  // Until there are lines, everybody who is in stands open under the open places.
  const free = !chip && !query ? loose : [];
  const quiet = free.filter((one) => fits(one, "none"));
  const early = it.roster ? [] : free.filter((one) => fits(one, "in"));
  const shown = [...quiet, ...early, ...flat];
  // Once roll call has begun the head counts who is here, in the words of Next and Roll call.
  const marks = game.attendance.map(({ status }) => status).filter(Boolean);
  const here = rollCount(marks);
  const lit = marks.length ? here.here + here.late : coming;
  const cells = {
    lead: true,
    fact: true,
    badge: game.people.some(
      (person) =>
        statusOf(person.id) === "maybe" ||
        (markOf(person.id) ?? "here") !== "here" ||
        person.issues.some((issue) => issueTag(issue)),
    ),
  };
  return (
    <Group
      className="rally-board__list"
      name={marks.length ? rollWords(here) : "In"}
      fact={marks.length ? undefined : `${coming} of ${game.people.length}`}
      action={
        time.beforeStart && nudgeTargets(game).length > 0 ? (
          <ListNudge
            gameId={game.id}
            count={nudgeTargets(game).length}
            guild={game.guildId}
            timeZone={game.timeZone}
            online={online}
          />
        ) : undefined
      }
    >
      <div className="rally-board__ticks" aria-hidden>
        {game.people.map(({ id }, at) => (
          <i key={id} data-on={at < lit ? "" : undefined} />
        ))}
      </div>
      <SearchField
        label="Name or number"
        hideLabel
        placeholder="Name or number"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div data-tour={open.length ? "gd-line-short" : "gd-line-in"}>
        <Chips
          label="Show"
          single
          options={(
            [
              // With lines on, nothing chosen is everybody, as in Roll call.
              ...(enabled ? [["all", "All"]] : []),
              ["in", "In"],
              ...(enabled ? [["short", "Open"]] : []),
              ["maybe", "Maybe"],
              ["none", NO_REPLY],
              ["out", "Out"],
              ["waitlist", "Waitlist"],
              ["issues", ISSUES_LABEL],
            ] as [Chip | "all", string][]
          )
            .filter(
              ([value]) =>
                value === "all" ||
                value === "in" ||
                value === chip ||
                (value === "issues" ? count(value) : count(value) !== 0),
            )
            .map(([value, label]) => ({
              value,
              label,
              count:
                value === "all"
                  ? game.people.length
                  : (count(value) ?? undefined),
            }))}
          value={chip ? [chip] : enabled ? ["all"] : []}
          onChange={([value]) =>
            update({ show: value === "all" ? undefined : value })
          }
        />
      </div>
      {none ? (
        <Empty>Nobody</Empty>
      ) : (
        (gaps.length > 0 || seated.length > 0 || shown.length > 0) && (
          <RowList label="Players" cells={cells}>
            {gaps}
            {[...quiet, ...early].map((person) => row(person))}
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
            <RowList label={title} cells={cells}>
              {list.map((person) => row(person))}
            </RowList>
          </details>
        ))}
    </Group>
  );
}
