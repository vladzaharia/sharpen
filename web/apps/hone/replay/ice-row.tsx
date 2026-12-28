import { ChevronDown, LocateFixed, Shirt } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { Task } from "../../../shell/side";
import {
  type Chosen,
  goOn,
  isOn,
  nobody,
  type Place,
  type Six,
  seat,
  wornByMe,
} from "./on-ice";
import type { Layers } from "./trails";
import type { OnIce } from "./world/layers";

/** Who is on the ice, moment by moment, and whom the picture stays on. While a
 * minute is still read, the row keeps what it had. */
export function useOnIce(
  layers: Layers | undefined,
  now: number,
  chosen: Chosen | undefined,
  choose: (who: Chosen | undefined) => void,
) {
  const [six, sit] = useState<Six>(nobody);
  const tenth = Math.round(now * 10) / 10;
  const list = useMemo(
    () => (layers?.held(tenth, tenth) ? layers.on(tenth) : undefined),
    [layers, tenth],
  );
  const [last, read] = useState<readonly OnIce[]>();
  if (list && list !== last) {
    read(list);
    sit(seat(six, list));
    const who = goOn(chosen, list);
    if (who !== chosen) choose(who);
  }
  return {
    six,
    list: last ?? [],
    out: !!chosen && !!last && !isOn(chosen, last),
  };
}

/** My number as the film shows it. The row and "You" say the same one, whatever my
 * profile says; `known` only stands in while the record says none. */
export function useMyNumber(
  layers: Layers | undefined,
  now: number,
  list: readonly OnIce[],
  known: number | null,
) {
  const begun =
    layers?.myShifts().filter(({ from }) => from <= now).length ?? 0;
  const read = useMemo(
    () => (layers ? wornByMe(layers, begun) : null),
    [layers, begun],
  );
  const here = list.find((one) => one.mine && one.number !== null);
  return here?.number ?? read ?? known;
}

const worn = ({ number }: Pick<Place, "number">) =>
  number === null ? <Shirt aria-hidden /> : number;

/** What a sweater is called: the name where one is told. */
export type NameOf = (
  who: Pick<Place, "side" | "number">,
) => string | undefined;

/** A sweater, in words. */
export function named(place: Place | null, name?: string) {
  if (!place) return "Nobody";
  const { number, mine, gone } = place;
  const who = mine
    ? number === null
      ? "You"
      : `${number} You`
    : number === null
      ? "Skater without a number"
      : name
        ? `${number} ${name}`
        : `Number ${number}`;
  return gone ? `${who}, off the ice` : who;
}

/** One place of the six. Whoever comes in rolls over the one who left. */
function IceKey({
  place,
  name,
  followed,
  playing,
  press,
}: {
  place: Place | null;
  name?: string;
  followed: boolean;
  playing: boolean;
  press(): void;
}) {
  const [seen, see] = useState<{ place: Place | null; was?: Place }>({ place });
  if (seen.place !== place) {
    const other =
      seen.place?.number !== place?.number || seen.place?.mine !== place?.mine;
    see({
      place,
      was: other
        ? playing && place && seen.place
          ? seen.place
          : undefined
        : seen.was,
    });
  }
  const off = !!place?.gone;
  return (
    <button
      type="button"
      className="hone-ice-row__key"
      aria-label={named(place, name)}
      aria-pressed={place && !off ? followed : undefined}
      aria-disabled={off || undefined}
      disabled={!place}
      data-mine={place?.mine || undefined}
      onClick={() => {
        if (!off) press();
      }}
    >
      {seen.was && (
        <span
          key={`was ${seen.was.key}`}
          className="hone-ice-row__number"
          data-out
          aria-hidden
        >
          {worn(seen.was)}
        </span>
      )}
      {place && (
        <span
          key={`${place.number} ${place.mine}`}
          className="hone-ice-row__number"
          data-in={seen.was ? "" : undefined}
        >
          {worn(place)}
        </span>
      )}
    </button>
  );
}

/** The six places under the film. */
export function OnTheIce({
  six,
  chosen,
  playing,
  press,
  nameOf,
}: {
  nameOf: NameOf;
  six: Six;
  chosen?: Chosen;
  playing: boolean;
  press(who: Place): void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: buttons, not a form
    <div className="hone-ice-row__six" role="group" aria-label="On the ice">
      {six.map((place, i) => (
        <IceKey
          // biome-ignore lint/suspicious/noArrayIndexKey: the place is the key
          key={i}
          place={place}
          name={place ? nameOf(place) : undefined}
          followed={!!chosen && !!place && same(chosen, place)}
          playing={playing}
          press={() => place && press(place)}
        />
      ))}
    </div>
  );
}

export const same = (a: Chosen, b: Place) =>
  a.mine ? b.mine : !b.mine && a.key === b.key;

function Tile({ who }: { who: Pick<Place, "number"> }) {
  return <b className="hone-ice-row__tile">{worn(who)}</b>;
}

/** Who the page is about now, and the way to everybody else. */
export function WhoKey({
  chosen,
  out,
  me,
  open,
  press,
  nameOf,
}: {
  nameOf: NameOf;
  chosen?: Chosen;
  out: boolean;
  /** I played, with this number where it is known. */
  me?: { number: number | null };
  open: boolean;
  press(): void;
}) {
  const who = chosen?.mine ? { number: me?.number ?? chosen.number } : chosen;
  const word =
    chosen && !chosen.mine ? (nameOf(chosen) ?? wordFor(chosen)) : "You";
  const shown = who ?? me;
  return (
    <button
      type="button"
      className="hone-ice-row__who"
      data-follow
      data-me={(shown && word === "You") || undefined}
      data-out={out || undefined}
      aria-expanded={open}
      aria-label={
        shown
          ? `Follow, ${shown.number ?? ""} ${word}${out ? ", off the ice" : ""}`.replace(
              /\s+/g,
              " ",
            )
          : "Follow, Everyone"
      }
      onClick={press}
    >
      {shown && <Tile who={shown} />}
      <span>{shown ? word : "Everyone"}</span>
      <ChevronDown aria-hidden />
    </button>
  );
}

export const wordFor = ({ kind }: Pick<Place, "kind">) =>
  kind === "goalie" ? "Goalie" : "Skater";

/** The whole team: who is on now by the record's key, the others by their number,
 * who are followed from their next shift on. */
export function team(
  numbers: readonly number[],
  list: readonly OnIce[],
  mine?: number | null,
): Chosen[] {
  const here = list.filter((one) => !one.mine && one.number !== null);
  const known = new Set([mine, ...here.map((one) => one.number)]);
  const rest = [...new Set(numbers)]
    .filter((number) => !known.has(number))
    .map((number) => ({
      key: "",
      kind: "skater" as const,
      number,
      mine: false,
    }));
  return [...here, ...rest].sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
}

export function FollowList({
  people,
  chosen,
  me,
  wide,
  pick,
  close,
  nameOf,
}: {
  nameOf: NameOf;
  people: readonly Chosen[];
  chosen?: Chosen;
  me?: { number: number | null };
  /** Over the whole screen the list lies above the keys. */
  wide: boolean;
  pick(who?: Chosen): void;
  close(): void;
}) {
  const away = useEffectEvent(close);
  useEffect(() => {
    if (!wide) return;
    const press = ({ target }: Event) => {
      if (!(target instanceof Element)) return;
      if (!target.closest(".hone-ice-row__team, [data-follow]")) away();
    };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, [wide]);
  const rows = (
    <ul className="hone-ice-row__team" data-over={wide || undefined}>
      <li>
        <button
          type="button"
          aria-pressed={!chosen || chosen.mine}
          onClick={() => pick()}
        >
          {me && <Tile who={me} />}
          {me ? "You" : "Everyone"}
        </button>
      </li>
      {people.map((who) => (
        <li key={who.key || `number ${who.number}`}>
          <button
            type="button"
            aria-pressed={
              !!chosen &&
              !chosen.mine &&
              (who.key ? chosen.key === who.key : chosen.number === who.number)
            }
            onClick={() => pick(who)}
          >
            <Tile who={who} />
            {nameOf(who) ?? wordFor(who)}
          </button>
        </li>
      ))}
    </ul>
  );
  return wide ? (
    rows
  ) : (
    <Task title="Follow" paint="plus" onClose={close}>
      {rows}
    </Task>
  );
}

/** The word of the angle while the picture stays on somebody. */
export function OnWhom({ number }: { number: number | null }) {
  return (
    <>
      <LocateFixed aria-hidden />
      {number ?? <Shirt aria-hidden />}
    </>
  );
}
