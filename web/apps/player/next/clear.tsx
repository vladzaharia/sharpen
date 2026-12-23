import { Link } from "@tanstack/react-router";
import { CalendarDays, Compass, TrendingUp } from "lucide-react";
import type { ReactElement } from "react";
import {
  Actions,
  Facts,
  Foot,
  Group,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { moduleOn } from "../../../../src/core/module-registry";
import { playerPaths } from "../../../routes";
import { Floor } from "../../../shell/floor";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { calendarDay } from "../../calendar/dates";
import { GoalNet, Stick } from "../../calendar/signs";
import { TIMED } from "../rows";
import { clock, clubSearch, dayNumber, weekday } from "../shared";
import { useHome } from "./context";
import iceNear from "./ice-near.css?url";
import { ComingUp, LastGame } from "./night";
import { ACTION, crestOf, inAction, RinkDoor } from "./parts";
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
      <Touches of="clear" title="Coming up" paint="snow">
        <ComingUp rows={ahead} />
        <IceNear />
        <LastGame />
      </Touches>
    </>
  );
}

export function IceNear() {
  const { data, now } = useHome();
  const scope = useWorkspace();
  const open = data.availableIce?.filter(({ startsAt }) => startsAt > now);
  if (!moduleOn(scope, "stick-puck") || !open?.length) return null;
  return (
    <Group name="Ice near you">
      <Styles href={iceNear} />
      <RowList label="Ice near you" cells={TIMED}>
        {open.map((one) => (
          <ListRow
            key={`${one.rinkId}-${one.rinkName}-${one.kind}-${one.startsAt}-${one.group}`}
            lead={
              <span className="stride-ice-near">
                <span>
                  {dayNumber(one.startsAt, data.timeZone)}
                  <small>{weekday(one.startsAt, data.timeZone)}</small>
                </span>
                {one.kind === "drop-in" ? (
                  <GoalNet size={28} />
                ) : (
                  <Stick size={28} />
                )}
              </span>
            }
            name={one.kindName}
            meta={[one.rinkName, one.surface, one.group]
              .filter(Boolean)
              .join(", ")}
            fact={clock(one.startsAt, data.timeZone)}
            open={
              <Link
                to={playerPaths.schedule}
                search={(current) =>
                  scopedSearch(current, scope.guild, {
                    day: calendarDay(one.startsAt, data.timeZone),
                    view: "agenda",
                    mode: "all",
                    types: one.kind,
                    rinks: one.rinkId,
                    iceTime: one.key,
                  })
                }
              />
            }
          />
        ))}
      </RowList>
      {/* The first session's rink: the product knows no distances here. */}
      {open.slice(0, 1).map((one) => (
        <RinkDoor
          key={one.rinkId}
          rink={one.rinkName}
          surface={one.surface}
          rinkId={one.rinkId}
        />
      ))}
    </Group>
  );
}
