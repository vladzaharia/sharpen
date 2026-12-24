import { Link, useSearch } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { Poster, Sweater } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { PLAYER_ADD, SUSPENDED } from "../../../src/copy";
import type {
  GamedayPlayer,
  GamedayPlayers,
} from "../../../src/team/gameday-home";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import season from "../player/season.css?url";
import { plural } from "../player/shared";
import { useFieldTop } from "./field-top";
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
  line,
  action,
  of,
  beside,
  children,
}: {
  title: string;
  tab?: RallySeasonView;
  paint: Paint;
  line?: ReactNode;
  /** What can be done, at the end of that line. */
  action?: ReactNode;
  /** Whose it is, so another player starts at the top. */
  of?: string;
  beside?: ReactNode;
  children: ReactNode;
}) {
  const { pane } = useFrame();
  useFieldTop(paint);
  return (
    <>
      <Styles href={season} />
      <div
        className="stride-season rally-roster"
        data-full={!beside || undefined}
      >
        <div className="stride-season__over" {...paintProps(paint)}>
          <SeasonTabs value={tab} line={line} action={action} />
        </div>
        <div className="stride-season__hero" {...paintProps(paint)}>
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

export function AddButton({ onAdd }: { onAdd: () => void }) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={onAdd}>
      <UserPlus aria-hidden />
      {PLAYER_ADD}
    </button>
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
            style={{ "--n": many } as CSSProperties}
          >
            {rack.map((player, column) => (
              <li
                key={player.personId}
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
                    name={firstName(player.name)}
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

/** A team without players: the sweater nobody wears yet. */
export function NoPlayers({
  colors,
  onAdd,
}: {
  colors?: { primary: string; secondary: string };
  onAdd: () => void;
}) {
  return (
    <div className="stride-season__none">
      <Sweater number="" colors={colors} />
      <Poster as="h2" lines={["No players"]} cap={0.16} />
      <div className="stride-season__stand">
        <button
          type="button"
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          onClick={onAdd}
        >
          {PLAYER_ADD}
        </button>
      </div>
    </div>
  );
}
