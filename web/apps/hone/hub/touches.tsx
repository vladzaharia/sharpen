import { SquarePen } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, PlanBar, RowList } from "../../../../packages/ui/src";
import { BUILD_PLAN } from "../../../../src/copy";
import { Touches } from "../../../shell/side";
import { plural } from "../../../team/format";
import { when } from "../data";
import type { HomeProps } from "../hub";
import { iceStyle } from "../lesson/ice";
import { planParts } from "./rest";

/** Beside the home on a desktop, behind Details on a phone. */
export function HoneTouches({
  data,
  staff,
  go,
  more,
  tools,
}: HomeProps & { more: ReactNode; tools: ReactNode }) {
  const { plan, log } = data.practice;
  const parts = plan ? planParts(plan.drills) : [];
  return (
    <Touches of="hone" title="Details" paint="steel">
      <div className="hone-home__side" style={iceStyle}>
        {parts.length > 0 && (
          <>
            <PlanBar label="The time of each drill" parts={parts} />
            <RowList label="Drills of the plan" cells={{ last: true }}>
              {parts.map(({ name, minutes }, at) => (
                <ListRow
                  // biome-ignore lint/suspicious/noArrayIndexKey: a plan can hold a drill twice
                  key={at}
                  item={name}
                  name={name}
                  meta={`${minutes} min`}
                />
              ))}
            </RowList>
          </>
        )}
        <Button wide onClick={() => go("plan")}>
          <SquarePen aria-hidden /> {parts.length ? "Open plan" : BUILD_PLAN}
        </Button>
        {more}
        {!staff && log.length > 0 && (
          <RowList label="Training log" cells={{ last: true }}>
            {log.slice(0, 3).map((entry) => (
              <ListRow
                key={entry.at}
                item={entry.at}
                name={when(entry.at, Date.now() / 1000)}
                meta={[
                  `${entry.minutes} min`,
                  ...(entry.drills.length
                    ? [plural(entry.drills.length, "drill")]
                    : []),
                ].join(", ")}
                open={<button type="button" onClick={() => go("log")} />}
              />
            ))}
          </RowList>
        )}
        {tools}
      </div>
    </Touches>
  );
}
