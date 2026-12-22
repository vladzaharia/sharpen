import { DoorOpen, MapPin, Users } from "lucide-react";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Group,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import { useLayer } from "../../shell/layers";
import { Touches } from "../../shell/side";
import { TrainingLink } from "../calendar/training";
import { PlayerCoach } from "../hone/entry";
import type { Hero, PlayerGameRow } from "./api";
import { calledOff, isAhead, isOver } from "./calendar-look";
import { GameDetailsLink } from "./game-link";
import type { Trip } from "./next/context";
import { Duties, Replies } from "./next/night";
import { crestOf } from "./next/parts";
import { dayWord, isPractice, nameOf } from "./next/words";
import { clock, useWrite } from "./shared";

const ROW = { lead: true, last: true };

/** What touches an opened game: who comes, when to leave, where it is. */
export function CalendarGamePane({
  row,
  now,
  hero,
  trip,
}: {
  row: PlayerGameRow;
  now: number;
  hero?: Hero;
  trip?: Trip;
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
      {isAhead(row, now) && <Near row={row} />}
      {hero?.counts && !row.guest && <Who row={row} hero={hero} />}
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
      <Duties game={row} started={!isAhead(row, now)} />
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

function Who({ row, hero }: { row: PlayerGameRow; hero: Hero }) {
  const list = useLayer("replies");
  const { counts } = hero;
  if (!counts) return null;
  const { in: here, max } = counts.skaters;
  return (
    <Group name="Who's in" fact={max ? `${here} of ${max}` : `${here}`}>
      <RowList label="Who's in" cells={ROW}>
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
function Near({ row }: { row: PlayerGameRow }) {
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
    { id: row.id, name: nameOf(row), startsAt: row.startsAt },
    other,
  ].sort((a, b) => a.startsAt - b.startsAt);
  return (
    <Group name={title}>
      <RowList label={title} cells={{ lead: true, fact: true }}>
        {games.map((game) => (
          <ListRow
            key={game.id}
            name={game.name}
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
          confirm="I'm out"
          cancel="Stay in"
          onClose={() => setLeaving(undefined)}
          onConfirm={async () => {
            setLeaving(undefined);
            const said = await write("out-other", "answer", {
              gameId: leaving.id,
              status: "out",
              confirmed: true,
            });
            if (said.ok) said.notify(`Out of ${leaving.name}`);
          }}
        />
      )}
    </Group>
  );
}
