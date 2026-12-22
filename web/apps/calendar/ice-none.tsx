import { Link, useSearch } from "@tanstack/react-router";
import { CalendarDays, Compass, Map as RinkMap } from "lucide-react";
import type { ReactNode } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Foot,
  Group,
  Poster,
  RowList,
  Stack,
} from "../../../packages/ui/src";
import { useRinkBrowser } from "../../rinks/browse";
import { playerPaths } from "../../routes";
import { DetailsPlace } from "../../shell/place";
import { Touches } from "../../shell/side";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay } from "./dates";
import type { CalendarItem } from "./model";
import { ComingRow } from "./pane";
import { openAddress } from "./words";

const DAYS = 6;

/** Find ice with nothing to show: why, and the way on. */
export function NoIce({
  lines,
  name,
  sheet,
  children,
}: {
  lines: string[];
  name: string;
  sheet?: "drawn" | "missing";
  children: ReactNode;
}) {
  return (
    <Stack label="Ice" open="none" onOpen={() => {}}>
      <Block
        id="none"
        paint="steel"
        shut={{ name }}
        opened={{ sign: <Compass aria-hidden />, name }}
      >
        <Poster lines={lines} cap={0.2} />
        {sheet && <Sheet missing={sheet === "missing"} />}
        <Foot className="calendar-schedule__foot">{children}</Foot>
      </Block>
    </Stack>
  );
}

/** Public ice is not to be had here at all. */
export function IceShut({ off, close }: { off: boolean; close(): void }) {
  const { server } = useWorkspace();
  const { show } = useRinkBrowser();
  return (
    <NoIce
      name={server?.name ?? "Public ice"}
      lines={off ? ["Public ice", "is off"] : ["No rinks", "listed"]}
      sheet={off ? "drawn" : "missing"}
    >
      <Button size="big" wide variant="primary" onClick={close}>
        <CalendarDays aria-hidden />
        Calendar
      </Button>
      <Actions>
        <Action sign={<RinkMap aria-hidden />} onClick={() => show()}>
          All rinks
        </Action>
        <span hidden>
          <DetailsPlace />
        </span>
      </Actions>
    </NoIce>
  );
}

/** Beside no ice: what stands in the calendar already. */
export function NextDays({
  plans,
  now,
  zone,
}: {
  plans: CalendarItem[];
  now: number;
  zone: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const coming = plans
    .filter(
      (plan) =>
        !plan.canPick && !plan.look.off && (plan.endsAt ?? plan.startsAt) > now,
    )
    .sort((a, b) => a.startsAt - b.startsAt)
    .slice(0, DAYS);
  return (
    <Touches of="ice-none" title="Your next days" paint="black">
      <Group name="Your next days" fact={coming.length ? undefined : "None"}>
        <RowList label="Your next days" cells={{ lead: true, fact: true }}>
          {coming.map((plan) => {
            const address = openAddress(plan.key);
            return (
              <ComingRow
                key={plan.key}
                look={plan.look}
                startsAt={plan.startsAt}
                zone={plan.timeZone ?? zone}
                open={
                  address ? (
                    <Link
                      to={playerPaths.schedule}
                      search={scopedSearch(search, guild, {
                        day: calendarDay(plan.startsAt, plan.timeZone ?? zone),
                        [address.field]: address.id,
                      })}
                    >
                      {null}
                    </Link>
                  ) : undefined
                }
              />
            );
          })}
        </RowList>
      </Group>
    </Touches>
  );
}

const DOTS = [
  [38, 26],
  [38, 74],
  [162, 26],
  [162, 74],
] as const;

/** A sheet of ice with its lines, or the empty place of one. */
const Sheet = ({ missing }: { missing: boolean }) => (
  <div className="calendar-find-ice__sheet" data-missing={missing || undefined}>
    <svg viewBox="-1 -1 202 102" aria-hidden="true">
      <rect width="200" height="100" rx="27" />
      {!missing && (
        <>
          <g data-line="blue">
            <path d="M74 0V100M126 0V100" />
            <circle cx="100" cy="50" r="15" />
          </g>
          <g data-line="red">
            <path d="M100 0V100M11 9V91M189 9V91" />
            {DOTS.map(([x, y]) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r="15" />
            ))}
          </g>
        </>
      )}
    </svg>
  </div>
);
