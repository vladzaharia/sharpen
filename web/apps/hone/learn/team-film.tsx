import { Play } from "lucide-react";
import { Button, Panel } from "../../../../packages/ui/src";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  type ScrimmageResource,
  scrimmageResources,
} from "../../../../src/team/coaching/scrimmage-resources";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import type { HoneData } from "../../../../src/team/coaching/view";
import { clubDay } from "../club-zone";

import { currentFocus } from "../learning";
import { replayClock } from "../replay/clock";
import type { Props } from "./types";

type ExampleSource = {
  item: ScrimmageResource;
} & (
  | { session: Scrimmage; game?: never }
  | { game: ReplayListing; session?: never }
);

// A selected report never borrows the example from a different recording.
// Otherwise respect the viewer's focus and the guide's ordering across dates.
export function suggested(
  { data, staff }: { data: HoneData; staff: boolean },
  sessions: Scrimmage[],
  dated: boolean,
): ExampleSource | undefined {
  const guide = data.learning;
  if (!guide) return;
  const role = dated ? "skater" : trainingPosition(data, staff);
  const focus = currentFocus(data, staff)?.card;
  const archive = new Map(
    sessions.flatMap((session) =>
      scrimmageResources(session, guide).map(
        (item) => [item.card, { session, item }] as const,
      ),
    ),
  );
  for (const card of focus ? [focus, ...guide.cards] : guide.cards) {
    if (card.role !== role) continue;
    const entry = archive.get(card);
    if (entry) return entry;
    if (dated || (card.source !== "play" && card.source !== "highlight"))
      continue;
    const sample = card.samples[0];
    const jump = sample?.jump;
    if (!sample || card.samples.length !== 1 || jump?.kind !== "replay")
      continue;
    const game = data.replays?.find(
      (g) =>
        g.game === sample.game &&
        g.id === jump.id &&
        g.startsAt === sample.startsAt &&
        jump.at >= 0 &&
        jump.at < g.seconds &&
        (g.kind !== "scrimmage" || role === "skater"),
    );
    if (game) return { game, item: { card, jump } };
  }
}

export function Example({
  item,
  jump,
  staff,
  busy,
  practice,
  date,
  title = "Team film",
  playerNumber,
  said,
}: {
  /** What the page already says large above; it is not said again here. */
  said?: string;
  playerNumber?: number;
  title?: string;
  date?: number;
  item: ScrimmageResource;
  jump?: Props["jump"];
  staff: boolean;
  busy?: boolean;
  practice: (id: string) => void;
}) {
  const { card, jump: moment, shift } = item;
  return (
    <section className="hp-stack hp-sessions hr-tight">
      <div className="hl-heading hr-spread">
        <h2>{title}</h2>
        {(!staff || playerNumber !== undefined) && shift !== undefined && (
          <span className="hp-meta hr-meta">
            During {staff ? `#${playerNumber}’s` : "your"} shift {shift}
          </span>
        )}
      </div>
      <Panel className="hl-session">
        <h3>
          {date !== undefined && <>{clubDay(date)}, </>}
          {card.title}
        </h3>
        {card.scene && <p>{card.scene.read}</p>}
        {card.lesson.cue !== said && (
          <p>
            {card.scene && <strong>Next time: </strong>}
            {card.lesson.cue}
          </p>
        )}
        {card.scene?.limit && (
          <p className="hp-meta hr-meta">{card.scene.limit}</p>
        )}
        <div className="hp-actions hr-lesson-actions">
          {jump && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => jump(moment, card.id)}
            >
              <Play size={16} aria-hidden /> Watch {replayClock(moment.at)}
            </Button>
          )}
          <Button disabled={busy} onClick={() => practice(card.id)}>
            Practice from film
          </Button>
        </div>
      </Panel>
    </section>
  );
}
