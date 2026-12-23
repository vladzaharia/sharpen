import { Link } from "@tanstack/react-router";
import { Shirt } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { Group, Plate } from "../../../packages/ui/src";
import { move } from "../../../packages/ui/src/motion";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { Art, Foot } from "../../parts/season/card";
import type { Look } from "../../parts/season/look";
import { Styles } from "../../shell/styles";
import person from "../player/person.css?url";
import { ReliabilityRows } from "./duties";
import { PhoneRow } from "./phone";
import { PlayerDiscipline } from "./player-discipline";
import { RosterFrame, usePlayerLink } from "./roster";
import { firstName, positionWords, rankWord } from "./roster-words";
import { RemovePlayer } from "./team-ops";

/** One player: how to reach them first, and what a Captain keeps about them beside it. */
export function PlayerPage({
  player,
  players,
  me,
  look,
  guild,
  csrf,
  team,
  open,
  onClose,
  children,
}: {
  player: GamedayPlayer;
  players: GamedayPlayer[];
  me?: string | null;
  look: Look;
  guild: string;
  csrf: string;
  team: string;
  open: (id: string) => void;
  onClose: () => void;
  /** The newest report, for a team that has them. */
  children?: ReactNode;
}) {
  const id = player.personId;
  const card = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const seen = useRef<string>(undefined);
  useEffect(() => {
    const before = seen.current;
    seen.current = id;
    if (before === id) return;
    if (!before) {
      window.scrollTo(0, 0);
      title.current?.focus({ preventScroll: true });
      return;
    }
    // Another player: their sweater comes up from the boards.
    const sweater = card.current?.querySelector<HTMLElement>(
      ".stride-season__card-sweater",
    );
    if (sweater)
      move(sweater, [{ translate: "0 0", opacity: 1 }], {
        from: { translate: "0 60px", opacity: 0 },
        ms: 440,
      });
  }, [id]);
  const rank = rankWord(player);
  const positions = positionWords(player);
  // One word beside the sweater; the rest stand under Record.
  const first = positionWords({
    ...player,
    positions: player.positions.slice(0, 1),
  });
  return (
    <>
      <Styles href={person} />
      <RosterFrame
        title={player.name}
        of={id}
        paint={look.hero}
        line={
          <button type="button" className="rally-roster__all" onClick={onClose}>
            <Shirt aria-hidden />
            All {players.length}
          </button>
        }
        beside={
          <div className="rally-roster__beside">
            {children}
            <Group name="Record">
              <dl className="rally-roster__facts">
                {rank && (
                  <div>
                    <dt>Rank</dt>
                    <dd>{rank}</dd>
                  </div>
                )}
                {positions && (
                  <div>
                    <dt>
                      {player.positions.length > 1 ? "Positions" : "Position"}
                    </dt>
                    <dd>{positions}</dd>
                  </div>
                )}
                <ReliabilityRows guild={guild} team={team} personId={id} />
              </dl>
            </Group>
            <PlayerDiscipline guild={guild} team={team} personId={id} />
            {player.removable && (
              <RemovePlayer
                key={id}
                guild={guild}
                team={team}
                personId={id}
                name={player.name}
                onRemoved={onClose}
              />
            )}
          </div>
        }
      >
        <div className="stride-season__card" ref={card}>
          <div className="stride-season__card-side" data-side>
            <Art
              figure={{ number: player.number, of: first }}
              person={{ name: player.name, numeral: player.number }}
              colors={look.light}
              named={
                <h2
                  className="stride-season__card-named"
                  ref={title}
                  tabIndex={-1}
                >
                  {player.name} {rank && <small>{rank}</small>}
                </h2>
              }
            />
            <Foot look={look}>
              <div className="rally-roster__reach">
                <PhoneRow
                  key={id}
                  guild={guild}
                  csrf={csrf}
                  team={team}
                  personId={id}
                />
              </div>
              <Crew players={players} current={id} me={me} open={open} />
            </Foot>
          </div>
        </div>
      </RosterFrame>
    </>
  );
}

/** The others of the team, one tap away. */
function Crew({
  players,
  current,
  me,
  open,
}: {
  players: GamedayPlayer[];
  current: string;
  me?: string | null;
  open: (id: string) => void;
}) {
  const row = useRef<HTMLUListElement>(null);
  const to = usePlayerLink(open);
  // Only the row moves, never the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another player or a longer row moves the middle.
  useLayoutEffect(() => {
    const on = row.current?.querySelector<HTMLElement>("[aria-current]");
    if (row.current && on)
      row.current.scrollLeft =
        on.offsetLeft - (row.current.clientWidth - on.offsetWidth) / 2;
  }, [current, players.length]);
  if (players.length < 2) return null;
  return (
    <ul ref={row} className="stride-person__crew" aria-label="Teammates">
      {players.map((mate) => (
        <li key={mate.personId}>
          <Link
            {...to(mate.personId)}
            resetScroll={false}
            aria-current={mate.personId === current ? "page" : undefined}
          >
            <Plate number={mate.number || null} size={36} />
            <span>{mate.personId === me ? "You" : firstName(mate.name)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
