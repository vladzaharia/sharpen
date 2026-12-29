import type { ReactNode } from "react";
import { Climb } from "../../../../packages/ui/src";
import { goalieCounters } from "../../../../src/team/coaching/reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import { topics } from "../../../../src/team/coaching/topics";
import type { HubData } from "../data";
import { answered } from "../replay/answer";
import { type Moment, moments } from "../replay/moments";
import { drillFor } from "../training-choice";

export type Clips = { game: ReplayListing; list: Moment[] };

/** The latest game with plays that were looked at. */
export function latestClips(data: HubData, staff: boolean): Clips | undefined {
  for (const game of data.replays ?? []) {
    // A goalie is shown what a goalie answers, never a skater's play.
    const list = moments(data, game, staff).flatMap(({ moment }) =>
      moment && (!moment.goalie || inNet(moment.key)) ? [moment] : [],
    );
    // A clip with something to do next time comes before one to repeat.
    const asks = (moment: Moment) => (answered(moment, moment.goalie) ? 0 : 1);
    if (list.length)
      return { game, list: list.toSorted((a, b) => asks(a) - asks(b)) };
  }
}

const inNet = (key: Moment["key"]) =>
  topics[key].kind === "goalie" || !!goalieCounters[key];

/** A large line on the slope with its figure right behind it. */
export function Heading({
  children,
  fact,
}: {
  children: ReactNode;
  fact?: ReactNode;
}) {
  return (
    <div className="hone-home__head">
      <Climb as="h3">
        {children}
        {fact && <small>{fact}</small>}
      </Climb>
    </div>
  );
}

/** What a goalie does against another team is a drill of its own. */
export const drillOf = ({ key, goalie }: Pick<Moment, "key" | "goalie">) =>
  drillFor(key, goalie && topics[key].kind === "scout");
