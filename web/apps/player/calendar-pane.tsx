import { DoorOpen, MapPin, Users } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Crest,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../packages/ui/src";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import type { WhosIn } from "../../../src/team/whos-in";
import { useLayer } from "../../shell/layers";
import { Touches } from "../../shell/side";
import { TrainingLink } from "../calendar/training";
import { PlayerCoach } from "../hone/entry";
import type { Hero, PlayerGameRow } from "./api";
import { usePlayerIdentity } from "./app";
import { calledOff, isAhead, isOver } from "./calendar-look";
import { Duties } from "./duties";
import { GameDetailsLink } from "./game-link";
import { inGroups, Replies } from "./next/night";
import { crestOf } from "./next/parts";
import { dayWord, isPractice, nameOf } from "./next/words";
import { clock, ownTeam, useWrite } from "./shared";
import { type Trip, useTripOf } from "./trip";

const ROW = { lead: true, last: true };

/** What touches an opened game: who comes, when to leave, where it is. */
export function CalendarGamePane({
  row,
  now,
  hero,
  who,
  trip,
  near,
}: {
  row: PlayerGameRow;
  now: number;
  hero?: Hero;
  who?: WhosIn;
  trip?: Trip;
  near?: PlayerGameRow;
}) {
  const { startsAt, timeZone } = row;
  const day = dayWord(startsAt, now, timeZone);
  const over = isOver(row, now);
  const room = row.room ? row.room.label : hero?.lockerRoom;
  const practice = isPractice(row);
  return (
    <Touches
      of={`game-${row.id}`}
      title={practice ? `${day}, practice` : day}
      paint="black"
      fact={clock(startsAt, timeZone)}
    >
      {isAhead(row, now) && <Near row={row} near={near} />}
      {hero?.counts && !row.guest && <Who row={row} hero={hero} who={who} />}
      {trip && row.mine?.status !== "out" && (
        <Group name="Your night">
          <dl className="cal-times">
            {(
              [
                ["Leave", trip.leave],
                ["Arrive", trip.arrive],
                ["Dressed", trip.dress],
                [practice ? "On the ice" : "Puck drop", startsAt],
                ["Home", trip.back],
              ] as const
            ).map(
              ([word, at]) =>
                at && (
                  <div key={word}>
                    <dt>{word}</dt>
                    <dd>{clock(at, timeZone)}</dd>
                  </div>
                ),
            )}
          </dl>
        </Group>
      )}
      {(row.rink || room) && (
        <Group name="Where">
          <RowList label="Where" cells={ROW}>
            {row.rink && (
              <ListRow
                lead={<MapPin aria-hidden />}
                name={row.rink}
                open={
                  rinkGuideFor(row.rink) ? (
                    <GameDetailsLink origin="schedule" gameId={row.id} venue>
                      {null}
                    </GameDetailsLink>
                  ) : undefined
                }
              />
            )}
            {room && <ListRow lead={<DoorOpen aria-hidden />} name={room} />}
          </RowList>
        </Group>
      )}
      {!row.guest && (
        <Duties
          gameId={row.id}
          count={row.dutyCount}
          rows={row.duties.map((duty) => ({
            duty,
            mine: true,
            mayPass: isAhead(row, now),
          }))}
        />
      )}
      <Group name={practice ? "Practice" : "The game"}>
        <RowList label={nameOf(row)} cells={ROW}>
          <ListRow
            lead={crestOf(row)}
            name={practice ? "Practice details" : "Game details"}
            open={
              <GameDetailsLink guide origin="schedule" gameId={row.id}>
                {null}
              </GameDetailsLink>
            }
          />
        </RowList>
      </Group>
      {!calledOff(row) && <PlayerCoach row={row} ended={over} />}
      {!calledOff(row) && practice && (
        <TrainingLink teamId={row.teamId} ended={over} />
      )}
    </Touches>
  );
}

function Who({
  row,
  hero,
  who,
}: {
  row: PlayerGameRow;
  hero: Hero;
  who?: WhosIn;
}) {
  const list = useLayer("replies");
  const { data: me } = usePlayerIdentity();
  const { counts } = hero;
  if (!counts) return null;
  const { in: here, max } = counts.skaters;
  const players = (who ? inGroups(who) : []).flatMap(({ key, rows }) =>
    rows.map((player) => ({ key, ...player })),
  );
  return (
    <Group name="Who’s in" fact={max ? `${here} of ${max}` : `${here}`}>
      <div className="calendar-day__who">
        {!!max && max <= 100 && (
          <span className="calendar-day__ticks" aria-hidden>
            {Array.from({ length: max }, (_, spot) => (
              <i
                // biome-ignore lint/suspicious/noArrayIndexKey: the spots are a fixed count
                key={spot}
                data-on={spot < here || undefined}
              />
            ))}
          </span>
        )}
        {players.length > 0 && (
          <ul className="calendar-day__plates">
            {players.map((player) => (
              <li key={player.personId}>
                <Plate
                  number={player.numeral}
                  letter={player.key === "goalies" ? "G" : undefined}
                  me={player.personId === me?.personId}
                  state={player.late ? "late" : undefined}
                  size={36}
                  label={player.name}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      <RowList label="Who’s in" cells={ROW}>
        <ListRow
          lead={<Users aria-hidden />}
          name="All replies"
          open={<button type="button" onClick={list.show} />}
        />
      </RowList>
      {list.open && <Replies game={row} onClose={list.close} />}
    </Group>
  );
}

/** Two games too near each other: leave either one from here. */
function Near({ row, near }: { row: PlayerGameRow; near?: PlayerGameRow }) {
  const tripOf = useTripOf();
  const { busy, write } = useWrite();
  const [leaving, setLeaving] = useState<{ id: string; name: string }>();
  const other = row.clashWith;
  if (!other) return null;
  const tonight = dayWord(other.startsAt, row.startsAt, row.timeZone);
  const title = tonight === "Tonight" ? "Two games tonight" : "Two games";
  const mine = {
    id: row.id,
    name: row.teamName,
    out: `Out of ${row.teamName}`,
  };
  const theirs = {
    id: other.id,
    name: other.out.replace(/^Out of /, ""),
    out: other.out,
  };
  const games = [
    { id: row.id, name: row.teamName, startsAt: row.startsAt, game: row },
    {
      id: other.id,
      name: near?.teamName ?? other.name,
      startsAt: other.startsAt,
      game: near,
    },
  ].sort((a, b) => a.startsAt - b.startsAt);
  /** Where it is, and the hour that decides: home from the first, there for the second. */
  const where = (game: PlayerGameRow, first: boolean) => {
    const trip = tripOf(game);
    const at = first ? trip?.back : trip?.arrive;
    return [
      game.rink,
      at && `${first ? "home" : "arrive"} ${clock(at, row.timeZone)}`,
    ]
      .filter(Boolean)
      .join(", ");
  };
  return (
    <Group name={title}>
      <RowList label={title} cells={{ lead: true, fact: true }}>
        {games.map(({ game: played, ...game }, at) => (
          <ListRow
            key={game.id}
            lead={
              played && <Crest team={ownTeam(played)} size={32} decorative />
            }
            name={game.name}
            meta={(played && where(played, at === 0)) || undefined}
            fact={clock(game.startsAt, row.timeZone)}
            open={
              <GameDetailsLink guide origin="schedule" gameId={game.id}>
                {null}
              </GameDetailsLink>
            }
          />
        ))}
      </RowList>
      <div className="cal-two">
        {(other.startsAt < row.startsAt ? [theirs, mine] : [mine, theirs]).map(
          (game) => (
            <Button
              key={game.id}
              disabled={busy !== null}
              onClick={() => setLeaving(game)}
            >
              {game.out}
            </Button>
          ),
        )}
      </div>
      {leaving && (
        <ConfirmDialog
          title={`Drop out of ${leaving.name}?`}
          confirm="I’m out"
          cancel="Stay in"
          onClose={() => setLeaving(undefined)}
          onConfirm={async () => {
            setLeaving(undefined);
            const said = await write("out-other", "answer", {
              gameId: leaving.id,
              status: "out",
              confirmed: true,
            });
            if (said.ok) said.notify(`Out of ${leaving.name}.`);
          }}
        />
      )}
    </Group>
  );
}
