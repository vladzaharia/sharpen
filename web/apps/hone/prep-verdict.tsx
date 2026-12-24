import { Check, RotateCcw } from "lucide-react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { count, unitOf } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { dayLabel } from "../../team/format";
import { place, type Verdict } from "./prep-words";

/** The open cue of a played game: this game's count, the one before struck. */
export function Counted({
  of: { finding, before },
  zone,
}: {
  of: Verdict;
  zone?: string;
}) {
  return (
    <div className="hone-prep__counted">
      <h2>{topics[finding.key].name}</h2>
      <p>
        <b>{count(finding)}</b>
        {before && (
          <span>
            <span className="sr-only">Before</span> <s>{count(before)}</s>{" "}
            {dayLabel(before.at, Date.now() / 1000, zone)}
          </span>
        )}
        <span className="hone-prep__of">
          {unitOf(finding.key, finding.seen)}
        </span>
      </p>
    </div>
  );
}

/** A tick or a miss for every cue that has a game before this one. */
export function Cues({
  verdicts,
  opponent,
  choose,
}: {
  verdicts: Verdict[];
  opponent?: string;
  choose(key: Metric): void;
}) {
  return (
    <RowList
      label="Cues"
      className="hone-prep__verdicts"
      cells={{ lead: true, fact: true }}
    >
      {verdicts.map(({ finding, scout, before, better }) => (
        <ListRow
          key={finding.key}
          item={finding.key}
          lead={
            better === undefined ? (
              <span />
            ) : better ? (
              <Check role="img" aria-label="Better" />
            ) : (
              <RotateCcw role="img" aria-label="Work on it" />
            )
          }
          name={topics[finding.key].name}
          meta={scout ? opponent : place(finding.key)}
          fact={
            <>
              {before && (
                <>
                  <span className="sr-only">Before</span> <s>
                    {count(before)}
                  </s>{" "}
                </>
              )}
              {count(finding)}
            </>
          }
          open={<button type="button" onClick={() => choose(finding.key)} />}
        />
      ))}
    </RowList>
  );
}
