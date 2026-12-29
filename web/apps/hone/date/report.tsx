import { Button } from "../../../../packages/ui/src";
import { count, roleOf } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  isRisk,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { previewDrill } from "../../../../src/training/practice";
import type { HubData, Visit } from "../data";
import { DrillStill } from "../film";
import { Row, Rows } from "../one/row";
import { coachingSetup, drillFor } from "../training-choice";

const improve = (f: Finding) => (isRisk(f.key) ? f.hits > 0 : f.hits < f.seen);

/** What the film of one date says in words: how it went, what to practice and
 * what to take into the next game. */
export function Report({
  data,
  staff,
  review,
  findings,
  habit,
  team,
  busy,
  pick,
  leave,
}: {
  data: Pick<HubData, "learning">;
  staff: boolean;
  review?: Recap;
  /** Every habit of this date. The one on top is told there. */
  findings: Finding[];
  habit?: Metric;
  /** Of everyone: the goalies' habits stand beside the skaters'. */
  team?: boolean;
  busy: boolean;
  pick: (habit: Metric) => void;
  leave: (visit: Visit) => void;
}) {
  const open = findings.find((f) => f.key === habit);
  const role = team ? undefined : (review?.role ?? (open && roleOf(open)));
  const others = findings.filter(
    (f) => f !== open && (!role || roleOf(f) === role),
  );
  const lists = [
    { name: "Keep doing", items: others.filter((f) => !improve(f)) },
    { name: "Next game", items: others.filter(improve) },
  ].filter(({ items }) => items.length);
  if (!review && !lists.length) return null;
  const { plan, drill = -1 } = review ?? {};
  const setup = coachingSetup(drill);
  const Heading = plan ? "h3" : "h2";
  const x = previewDrill(drill);
  // The drill on top is not offered a second time.
  const same =
    habit && topics[habit].drill === drill && drillFor(habit)?.detail === setup;
  const card =
    review && !staff
      ? data.learning?.cards.find(
          (c) => c.source === "report" && c.samples[0]?.game === review.gameId,
        )
      : undefined;
  return (
    <section className="hone-date__report">
      {plan && (
        <>
          <h2 className="hone-date__h">Film report</h2>
          <div className="hone-date__told">
            <div>
              {review?.focus && <p>{review.focus}</p>}
              <p>{plan.strength}</p>
              <p>
                <strong>On the replay</strong>
                {plan.after}
              </p>
              {plan.during !== (habit && topics[habit].action) && (
                <p>{plan.during}</p>
              )}
            </div>
            <div>
              <h3>Next practice</h3>
              <p>{plan.drill}</p>
              <p>{plan.measure}</p>
              {card && (
                <Button
                  disabled={busy}
                  onClick={() => leave({ page: "focus", detail: card.id })}
                >
                  Practice this report
                </Button>
              )}
              {x && !same && (
                <Rows label="Next practice">
                  <Row
                    still={<DrillStill drill={x} />}
                    name={x.title}
                    onOpen={() => leave({ page: drill, detail: setup })}
                  />
                </Rows>
              )}
            </div>
          </div>
        </>
      )}
      {lists.length > 0 && (
        <div className="hone-date__told">
          {lists.map(({ name, items }) => (
            <div key={name}>
              <Heading>{name}</Heading>
              <Rows label={name} plain small>
                {items.map((f) => (
                  <Row
                    key={f.key}
                    name={topics[f.key].name}
                    end={count(f)}
                    onOpen={() => pick(f.key)}
                  />
                ))}
              </Rows>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
