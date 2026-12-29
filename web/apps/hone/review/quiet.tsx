import { ChevronDown, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Menu, MenuItem, Poster } from "../../../../packages/ui/src";
import { ALL_DATES } from "../../../../src/copy";
import { Bare } from "../empty/art";
import { FilmStyles } from "../film/styles";
import { iceStyle } from "../lesson/ice";
import { Band, type Head } from "./band";
import css from "./bench.css?url";
import { type DateRow, gameDays, type Surface } from "./model";
import { Beside, Units } from "./units";

/** The dates a page can narrow to. */
export function Range({
  dates,
  game,
  busy,
  least = 2,
  choose,
}: {
  dates: DateRow[];
  game?: string;
  busy?: boolean;
  /** So many games make it a choice. */
  least?: number;
  choose: (game?: string) => void;
}) {
  const day = gameDays(dates.map((d) => d.at));
  const now = dates.find((d) => d.id === game);
  const name = now ? day(now.at) : ALL_DATES;
  if (dates.length < least) return dates[0] ? day(dates[0].at) : null;
  return (
    <Menu
      label="Games"
      align="end"
      disabled={busy}
      trigger={
        <button type="button" className="hone-bench__range" disabled={busy}>
          {name}
          <ChevronDown size={20} strokeWidth={2.6} aria-hidden />
        </button>
      }
    >
      <MenuItem disabled={!game} onClick={() => choose()}>
        {ALL_DATES}
      </MenuItem>
      {dates.map((d) => (
        <MenuItem
          key={d.id}
          disabled={d.id === game}
          onClick={() => choose(d.id)}
        >
          {day(d.at)}, {d.title}
        </MenuItem>
      ))}
    </Menu>
  );
}

export type Way = { label: string; sign: LucideIcon; go: () => void };

/** The small ways that stand beside the one button of an empty page. */
export function Ways({ act, ways }: { act?: Way; ways: Way[] }) {
  return (
    <div className="hone-bench__ways">
      <FilmStyles href={css} />
      {act && (
        <Button variant="primary" size="big" onClick={act.go}>
          <act.sign size={20} aria-hidden />
          {act.label}
        </Button>
      )}
      {ways.map(({ label, sign: Sign, go }) => (
        <button type="button" key={label} onClick={go}>
          <Sign size={20} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

/** A page with nothing seen yet: the rink, what is missing and the drills. */
export function Quiet({
  head,
  name,
  surface,
  lines,
  fact,
  act,
  ways,
  children,
}: {
  head: Head;
  name?: ReactNode;
  surface: Surface;
  lines: string[];
  fact?: ReactNode;
  act?: Way;
  ways?: Way[];
  /** What else is known, under the drills. */
  children?: ReactNode;
}) {
  return (
    <div className="hone-frame hone-bench hone-bench--quiet" style={iceStyle}>
      <Band head={head} name={name} paint="steel" fact={fact}>
        <Bare of="players" />
        <Poster lines={lines} cap={0.195} />
        <Ways act={act} ways={ways ?? []} />
      </Band>
      <Beside of={head} paint="steel">
        <Units practice={surface.practice} />
        {children}
      </Beside>
    </div>
  );
}
