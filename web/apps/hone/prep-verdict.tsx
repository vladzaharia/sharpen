import { ListRow, RowList } from "../../../packages/ui/src";
import { count, unitOf } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import { dayLabel } from "../../team/format";
import { place, type Verdict } from "./prep-words";

/** The open cue of a played game: this game's count, and the one before it. */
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
            Before {count(before)},{" "}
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

/** Each cue with its count, and the count of the game before. */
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
      cells={{ fact: true }}
    >
      {verdicts.map(({ finding, scout, before }) => (
        <ListRow
          key={finding.key}
          item={finding.key}
          name={topics[finding.key].name}
          meta={scout ? opponent : place(finding.key)}
          fact={
            <>
              {count(finding)}
              {before && <small>Before {count(before)}</small>}
            </>
          }
          open={<button type="button" onClick={() => choose(finding.key)} />}
        />
      ))}
    </RowList>
  );
}
