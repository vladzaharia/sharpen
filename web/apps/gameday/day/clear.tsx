import { Link } from "@tanstack/react-router";
import { Plus, Trophy } from "lucide-react";
import { useState } from "react";
import { Actions, Button, Facts, Foot } from "../../../../packages/ui/src";
import { Floor } from "../../../shell/floor";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { AddGameSheet } from "../game-actions";
import { gameOutcome } from "../game-facts";
import { useDay } from "./context";
import { GamesPane } from "./games";
import { ACTION, inAction, TheirCrest, useGameLink } from "./parts";
import { CalendarAction } from "./week";

/** Nothing needs the Captain: the last game, and the way to the next one. */
export function Clear() {
  const { home, guild, online, zone } = useDay();
  const [adding, setAdding] = useState(false);
  const [last] = home.played;
  const open = useGameLink({ id: last?.id ?? "" });
  return (
    <>
      <Facts
        items={
          last
            ? [
                {
                  sign: <TheirCrest game={last} />,
                  text: gameOutcome(last, home.team, home.now, zone),
                },
              ]
            : []
        }
      />
      <Foot>
        <Button
          variant="primary"
          size="big"
          wide
          disabled={!online}
          onClick={() => setAdding(true)}
        >
          <Plus aria-hidden />
          Add game
        </Button>
        <Actions>
          {last?.wrapUp && (
            <Link className={ACTION} {...open("after")}>
              {inAction(<Trophy aria-hidden />, "Wrap-up")}
            </Link>
          )}
          <CalendarAction />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Floor colors={home.team.jerseyColors?.home} />
      <Touches of="clear" title="Games" paint="snow">
        <GamesPane />
      </Touches>
      {adding && (
        <AddGameSheet
          guild={guild}
          teamId={home.team.id}
          stay
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}
