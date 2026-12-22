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
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { calendarDay } from "../../calendar/dates";
import { clock, dateShort, playerSearch } from "../shared";
import { useHome } from "./context";
import { Floor } from "./floor";
import { ComingUp, LastGame } from "./night";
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
  const { ahead, now, data } = useHome();
  const { guild } = useWorkspace();
  const search = playerSearch(guild);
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
      <Floor />
      <Touches of="clear" title="Coming up" paint="snow">
        <ComingUp rows={ahead} />
        <IceNear />
        <LastGame />
      </Touches>
    </>
  );
}

/** Without its name where the pane around it already says it. */
export function IceNear({ named = true }: { named?: boolean }) {
  const { data, now } = useHome();
  const scope = useWorkspace();
  const open = data.availableIce?.filter(({ startsAt }) => startsAt > now);
  if (!moduleOn(scope, "stick-puck") || !open?.length) return null;
  return (
    <Group name={named ? "Ice near you" : undefined}>
      <RowList label="Ice near you" cells={{ fact: true }}>
        {open.map((one) => (
          <ListRow
            key={`${one.rinkId}-${one.rinkName}-${one.kind}-${one.startsAt}-${one.group}`}
            name={one.kindName}
            meta={[
              dateShort(one.startsAt, data.timeZone),
              one.rinkName,
              one.surface,
              one.group,
            ]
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
                  })
                }
              />
            }
          />
        ))}
      </RowList>
    </Group>
  );
}
