import { type ComponentProps, type ReactNode, type Ref, useMemo } from "react";
import { Crest } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { SCOUTING, STRENGTH } from "../../../src/copy";
import type { HoneGame } from "../../../src/team/coaching/view";
import type { StrengthBlock } from "../../../src/team/strength/shown";
import { clock, dayLabel, plural } from "../../team/format";
import { FilmStyles } from "./film/styles";
import { Choice } from "./one/choice";
import { Head } from "./one/head";
import { BareIce } from "./prep-rink";
import { gameDay } from "./prep-words";
import { clubs, matchup, type Page, type Surface, scout } from "./review/model";
import { tendencies } from "./review/report-model";
import css from "./scout.css?url";
import { Strength } from "./strength";

/** The game that was played has a page of its own and no tab. */
export type Tab = "brief" | "habits" | "lines" | "after";
type Data = Surface["data"];

/** Only a league game is played against a club that can be scouted. */
export const opponentOf = ({ kind, opponent }: HoneGame) =>
  kind === "game" || kind === "playoff" ? opponent : undefined;
/** A game without such a club stands under its own name. */
export const idOf = (game: HoneGame) => opponentOf(game) ?? `game-${game.id}`;

type Rival = {
  id: string;
  name: string;
  colour?: string;
  next?: HoneGame;
  last?: HoneGame;
  /** Games on film. */
  played: number;
  /** Whether there is a report about how they play. */
  known: boolean;
};

/** Whom the team meets next, everyone with a report, and whom it met last. */
export function rivalsOf(data: Data): Rival[] {
  const { next, last } = data;
  const all = new Map<string, Rival>();
  const add = (id: string, name: string, more: Partial<Rival>) =>
    all.set(id, {
      played: 0,
      known: false,
      ...all.get(id),
      ...more,
      id,
      name: all.get(id)?.name ?? name,
    });
  if (next) add(idOf(next), next.title, { next, colour: next.color });
  for (const { id, name, side } of clubs(data))
    add(id, name, { known: true, played: side?.played ?? 0 });
  for (const m of data.evidence?.matchups ?? []) add(m.id, m.name, {});
  if (last) {
    const colour = all.get(idOf(last))?.colour ?? last.color;
    add(idOf(last), last.title, { last, colour });
  }
  return [...all.values()];
}

/** The habits of one club, open at the first of them. */
export function habitsOf(data: Data, id: string, game?: string): Page {
  const side = scout(data, id);
  const [first] = side ? [...tendencies(side, game), ...tendencies(side)] : [];
  const key = first?.key;
  return key
    ? { name: "opponent", id, game, key }
    : { name: "opponent", id, habits: true };
}

/** The view of one club. The game that was chosen stays from view to view. */
function pageOf(data: Data, rival: Rival, tab: Tab, game?: string): Page {
  const { id, next, last, known } = rival;
  if (tab === "habits" && known) return habitsOf(data, id, game);
  const met = matchup(data, id);
  if (tab === "lines" && (known || met))
    return { name: "match", id, game: met && game };
  if (tab === "after" && last) return { name: "prep", phase: 2 };
  if (next) return { name: "prep", phase: 0 };
  if (known) return { name: "opponent", id };
  return last ? { name: "prep", phase: 2 } : { name: "match", id };
}

/** Scouting is one place: the opponent stands in its line, and the views under
 * it say what to do, how they play and who goes out. */
export function Place({
  surface,
  tab,
  id,
  game: chosen,
  aside,
  below,
  ref,
  children,
}: {
  surface: Surface;
  tab: Tab;
  /** The club, or the game without one. */
  id?: string;
  /** The one game the view is about. */
  game?: string;
  /** Stands beside the field on a wide page and under it on a narrow one. */
  aside?: ReactNode;
  below?: ReactNode;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const { data, select } = surface;
  const rivals = useMemo(() => rivalsOf(data), [data]);
  const rival = rivals.find((r) => r.id === id);
  const when = (game: HoneGame) =>
    `${gameDay(game.startsAt, data.now, data.timeZone)}, ${clock(game.startsAt, data.timeZone)}`;
  const about = ({ next, last, played }: Rival) =>
    next
      ? when(next)
      : played
        ? `${plural(played, "game")} on film`
        : last && dayLabel(last.startsAt, Date.now() / 1000, data.timeZone);
  const game = rival && (tab === "after" ? rival.last : rival.next);
  const club = rival && !rival.id.startsWith("game-");
  return (
    <div className="hone-scout" ref={ref} {...paintProps("black")}>
      <FilmStyles href={css} />
      <div className="hone-scout__main">
        <Head
          id="scouting"
          title={SCOUTING}
          tone="opponent"
          color={rival?.colour}
          end={
            rivals.length > 0 && (
              <Choice
                label="Opponent"
                value={rival?.id ?? null}
                rows={rivals.map((r) => ({
                  id: r.id,
                  name: r.name,
                  fact: about(r),
                  still: (
                    <Crest
                      team={{ name: r.name, colour: r.colour }}
                      size={44}
                      decorative
                    />
                  ),
                  end: r.next && "Next",
                }))}
                onChange={(to) => {
                  const other = rivals.find((r) => r.id === to);
                  if (other) select(pageOf(data, other, tab));
                }}
              />
            )
          }
          under={
            rival && (
              <>
                <Crest
                  team={{ name: rival.name, colour: rival.colour }}
                  size={34}
                  decorative
                />
                <span>{game ? when(game) : about(rival)}</span>
              </>
            )
          }
          bar={
            rival && (
              <Slab<Exclude<Tab, "after">>
                views
                label={SCOUTING}
                value={tab === "after" ? null : tab}
                options={[
                  { value: "brief", label: "Brief" },
                  { value: "habits", label: "Habits", disabled: !rival.known },
                  { value: "lines", label: "Lines", disabled: !club },
                ]}
                onChange={(to) =>
                  to !== tab && select(pageOf(data, rival, to, chosen))
                }
              />
            )
          }
        >
          {children}
        </Head>
      </div>
      {aside && <div className="hone-scout__aside">{aside}</div>}
      {below && <div className="hone-scout__below">{below}</div>}
    </div>
  );
}

/** A part of the page, named as its sisters are. */
export const Part = ({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) => (
  <section className="hone-scout__part">
    <h2>{name}</h2>
    {children}
  </section>
);

/** What the division's scores say of the other team. */
export const Strengths = ({ block }: { block: StrengthBlock }) => (
  <Part name={STRENGTH.heading}>
    <Strength block={block} />
  </Part>
);

/** A view that has nothing to show, with the way on. */
export const Bare = ({
  lines,
  children,
  ...place
}: Omit<ComponentProps<typeof Place>, "ref" | "children"> & {
  lines: string[];
  children?: ReactNode;
}) => (
  <Place {...place}>
    <BareIce lines={lines}>{children}</BareIce>
  </Place>
);
