import { Link } from "@tanstack/react-router";
import { CalendarDays, Compass, TrendingUp } from "lucide-react";
import type { ReactElement } from "react";
import { Actions, Facts, Foot } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { moduleOn } from "../../../../src/core/module-registry";
import { playerPaths } from "../../../routes";
import { Floor } from "../../../shell/floor";
import { DetailsPlace } from "../../../shell/place";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { clubSearch } from "../shared";
import { Beside } from "./beside";
import { useHome } from "./context";
import { ACTION, crestOf, inAction } from "./parts";
import { dayWord, nameOf } from "./words";

export function FindIce({
  sign,
  main = false,
}: {
  sign: ReactElement;
  main?: boolean;
}) {
  const scope = useWorkspace();
  if (!moduleOn(scope, "stick-puck")) return null;
  return (
    <Link
      className={
        main
          ? buttonClass({ variant: "primary", size: "big", wide: true })
          : ACTION
      }
      to={playerPaths.schedule}
      search={(current) => scopedSearch(current, scope.guild, { mode: "all" })}
    >
      {main ? <>{sign} Find ice</> : inAction(sign, "Find ice")}
    </Link>
  );
}

/** Nothing needs the person: what is ahead, and ice to fill the evening with. */
export function Clear() {
  const { ahead, now, data, me } = useHome();
  const { guild } = useWorkspace();
  const search = clubSearch(guild);
  return (
    <>
      <Facts
        items={ahead.slice(0, 2).map((row) => {
          const zone = row.kind === "game" ? row.game.timeZone : data.timeZone;
          const day = dayWord(row.startsAt, now, zone);
          return row.kind === "game"
            ? { sign: crestOf(row.game), text: `${nameOf(row.game)}, ${day}` }
            : {
                icon: CalendarDays,
                text: `${row.kind === "ice" ? row.session.kindName : row.event.title}, ${day}`,
              };
        })}
      />
      <Foot>
        <FindIce main sign={<Compass aria-hidden />} />
        <Actions>
          <Link className={ACTION} to={playerPaths.schedule} search={search}>
            {inAction(<CalendarDays aria-hidden />, "Calendar")}
          </Link>
          <Link className={ACTION} to={playerPaths.profile} search={search}>
            {inAction(<TrendingUp aria-hidden />, "My season")}
          </Link>
          <DetailsPlace />
        </Actions>
      </Foot>
      <Floor colors={me?.teams[0]?.jerseyColors?.home} />
      <Beside of="clear" />
    </>
  );
}
