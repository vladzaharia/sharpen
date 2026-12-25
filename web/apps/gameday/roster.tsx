import { Link, useSearch } from "@tanstack/react-router";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { AddButton, Poster, Sweater } from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { wearOf } from "../../../packages/ui/src/wear";
import { PLAYER_ADD, SUSPENDED } from "../../../src/copy";
import type {
  GamedayPlayer,
  GamedayPlayers,
} from "../../../src/team/gameday-home";
import { KnownFrom } from "../../parts/known-from";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import season from "../player/season.css?url";
import { plural } from "../player/shared";
import {
  countsLine,
  firstName,
  marksOf,
  positionWords,
  racksOf,
  rankWord,
} from "./roster-words";
import { type RallySeasonView, SeasonTabs } from "./season-tabs";

const NO_CONTACT = "No contact";

/** The team's field up to the header, with one line over it and what stands beside it. */
export function RosterFrame({
  title,
  tab = "team",
  paint,
  dress,
  line,
  action,
  of,
  beside,
  children,
}: {
  title: string;
  tab?: RallySeasonView;
  paint: Paint;
  /** A field with nothing on it yet, dressed by a special theme. */
  dress?: boolean;
  line?: ReactNode;
  /** What can be done, at the end of that line. */
  action?: ReactNode;
  /** Whose it is, so another player starts at the top. */
  of?: string;
  beside?: ReactNode;
  children: ReactNode;
}) {
  const { pane } = useFrame();
  useTop(paint);
  return (
    <>
      <Styles href={season} />
      <div className="stride-season rally-roster">
        <div
          className="stride-season__over"
          {...paintProps(paint)}
          data-dress={dress ? "flush" : undefined}
        >
          <SeasonTabs value={tab} paint={paint} line={line} action={action} />
        </div>
        <div
          className="stride-season__hero"
          {...paintProps(paint)}
          data-dress={dress ? "" : undefined}
        >
          {children}
        </div>
        {beside && !pane && <div className="stride-season__rest">{beside}</div>}
      </div>
      {beside && pane && (
        <Touches of={of ?? title} title={title} paint="black">
          <div>{beside}</div>
        </Touches>
      )}
    </>
  );
}

/** A tap opens the player here; the address also works in a new tab. */
export function usePlayerLink(open: (id: string) => void) {
  const search = useSearch({ strict: false });
  return (id: string) => ({
    to: "." as const,
    search: { ...search, player: id, detail: undefined },
    onClick: (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      open(id);
    },
  });
}

export function AddFirst({ onAdd }: { onAdd: () => void }) {
  return (
    <AddButton variant="primary" aria-haspopup="dialog" onClick={onAdd}>
      {PLAYER_ADD}
    </AddButton>
  );
}

export function Rail({
  groups,
  me,
  colors,
  open,
}: {
  groups: GamedayPlayers["groups"];
  me?: string | null;
  colors?: { primary: string; secondary: string };
  open: (id: string) => void;
}) {
  const wide = !!useFrame().pane;
  const many = wide ? 7 : 4;
  const to = usePlayerLink(open);
  const counts = countsLine(groups);
  return (
    <>
      {counts && <p className="rally-roster__counts">{counts}</p>}
      <div className="stride-season__rail">
        {racksOf(
          groups.flatMap((group) => group.players),
          many,
        ).map((rack, row) => (
          <ul
            key={rack[0]?.personId}
            className="stride-season__rail-rack"
            data-plain=""
            style={{ "--n": many } as CSSProperties}
          >
            {rack.map((player, column) => (
              <li
                key={player.personId}
                data-wear={wearOf(player.personId)}
                style={
                  {
                    "--i": column,
                    "--at": row * many + column,
                  } as CSSProperties
                }
              >
                <Link
                  {...to(player.personId)}
                  data-player={player.personId}
                  data-me={player.personId === me || undefined}
                >
                  <Sweater
                    number={player.number}
                    name={player.name}
                    colors={colors}
                  />
                  <b>
                    {player.personId === me ? (
                      "You"
                    ) : (
                      <>
                        {firstName(player.name)}
                        {/* Two of one first name must not sound alike. */}
                        <span className="sr-only">
                          {player.name.slice(firstName(player.name).length)}
                        </span>
                      </>
                    )}
                  </b>
                  <KnownFrom known={player.known} />
                  <Under player={player} />
                </Link>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </>
  );
}

function Under({ player }: { player: GamedayPlayer }) {
  const marks = marksOf(player);
  if (marks.length)
    return marks.map((mark) => (
      <small key={mark} className="rally-roster__mark" data-mark={mark}>
        {mark === "suspended" ? SUSPENDED : NO_CONTACT}
      </small>
    ));
  const words = rankWord(player) ?? positionWords(player);
  return words ? <small>{words}</small> : null;
}

export const headcount = (count: number) => plural(count, "player");

/** A team without players: a sweater waits for the first. */
export const NoPlayers = ({
  colors,
  onAdd,
}: {
  colors?: { primary: string; secondary: string };
  onAdd: () => void;
}) => (
  <div className="stride-season__none">
    <Poster as="h2" lines={["No players"]} cap={0.2} />
    <Sweater colors={colors} />
    <div className="stride-season__stand">
      <AddButton
        variant="primary"
        size="big"
        wide
        aria-haspopup="dialog"
        onClick={onAdd}
      >
        {PLAYER_ADD}
      </AddButton>
    </div>
  </div>
);

/** The rail while nobody can be hung on it. */
export function BareRail() {
  const many = useFrame().pane ? 7 : 4;
  return (
    <div className="stride-season__rail" aria-hidden>
      {[0, 1].map((row) => (
        <div
          key={row}
          className="stride-season__rail-rack rally-roster__bare"
          data-plain=""
          style={{ "--n": many } as CSSProperties}
        >
          {Array.from({ length: many }, (_, column) => (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: a hook is its place
              key={column}
              style={{ "--i": column } as CSSProperties}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
