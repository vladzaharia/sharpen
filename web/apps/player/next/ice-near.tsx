import { Link } from "@tanstack/react-router";
import { Group, ListRow, RowList } from "../../../../packages/ui/src";
import { moduleOn } from "../../../../src/core/module-registry";
import { placeWords } from "../../../rinks/short";
import { playerPaths } from "../../../routes";
import { Styles } from "../../../shell/styles";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { calendarDay } from "../../calendar/dates";
import { GoalNet, Stick } from "../../calendar/signs";
import { TIMED } from "../rows";
import { clock, dayNumber, weekday } from "../shared";
import { useHome } from "./context";
import iceNear from "./ice-near.css?url";
import { RinkDoor } from "./parts";

/** The open ice that is still ahead, where the club has it on. */
export function useIceNear() {
  const { data, now } = useHome();
  const on = moduleOn(useWorkspace(), "stick-puck");
  return on
    ? (data.availableIce ?? []).filter(({ startsAt }) => startsAt > now)
    : [];
}

export function IceNear() {
  const { data } = useHome();
  const scope = useWorkspace();
  const open = useIceNear();
  if (!open.length) return null;
  return (
    <Group name="Ice near you">
      <Styles href={iceNear} />
      <RowList label="Ice near you" cells={TIMED}>
        {open.map((one) => (
          <ListRow
            key={`${one.rinkId}-${one.rinkName}-${one.kind}-${one.startsAt}-${one.group}`}
            item={`${one.rinkId}-${one.rinkName}-${one.kind}-${one.startsAt}-${one.group}`}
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
            meta={[placeWords(one.rinkName, one.surface), one.group]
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
