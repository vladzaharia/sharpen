import { useState } from "react";
import { ListRow, RowList, Ruler } from "../../../../packages/ui/src";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { previewDrill } from "../../../../src/training/practice";
import { summaries } from "../../../../src/training/summary";
import { appHref } from "../../../client";
import { Task } from "../../../shell/side";
import { ExternalLink } from "../../../workspace";
import { DrillStill } from "../film";
import type { HomeProps } from "../hub";
import { wings } from "../places";
import { setupCode } from "../training-choice";
import { Heading } from "./clips";

const MIN = 5;
const MAX = 60;

/** Every drill that fits the time, and the way to every other part. */
export function Library({
  onClose,
  ...props
}: HomeProps & { onClose(): void }) {
  const { data, staff, go, visit } = props;
  const goalie = trainingPosition(data, staff) === "goalie";
  const [words, setWords] = useState("");
  const [minutes, setMinutes] = useState(25);
  const found = drillsFor(words, minutes, goalie && !staff);
  const leave = (then: () => void) => () => {
    onClose();
    then();
  };
  return (
    <Task title="Drill library" paint="steel" onClose={onClose}>
      <div className="hone-home__library">
        <input
          className="input"
          type="search"
          aria-label="Search drills"
          placeholder="Search drills"
          value={words}
          onChange={(event) => setWords(event.target.value)}
        />
        <Ruler
          label="Minutes you have"
          min={MIN}
          max={MAX}
          step={5}
          value={minutes}
          ticks={5}
          unit="min"
          say={(n) => `${n} min`}
          onSeek={setMinutes}
        />
        {found.length ? (
          <RowList
            label="Drills that fit"
            cells={{ lead: true, fact: true, last: true }}
          >
            {found.slice(0, 6).map(({ i, title, minutes: length }) => {
              const x = previewDrill(i);
              return (
                <ListRow
                  key={i}
                  name={title}
                  lead={x && <DrillStill drill={x} cut />}
                  meta={x?.players}
                  fact={<b className="hone-home__min">{length} min</b>}
                  open={
                    <button
                      type="button"
                      onClick={leave(() => {
                        go(i, x ? setupCode(x) : undefined);
                      })}
                    />
                  }
                />
              );
            })}
          </RowList>
        ) : (
          <p role="status">No drills found</p>
        )}
        {wings(data, staff, goalie).map(({ name, doors }) => (
          <section key={name} className="hone-home__wing" data-wing={name}>
            <Heading>{name}</Heading>
            <ul>
              {doors.map((door) => (
                <li key={door.name}>
                  {"doc" in door ? (
                    <ExternalLink href={appHref(door.doc)}>
                      <door.icon aria-hidden />
                      {door.name}
                    </ExternalLink>
                  ) : (
                    <button
                      type="button"
                      onClick={leave(() =>
                        "go" in door ? go(...door.go) : visit?.(door.visit),
                      )}
                    >
                      <door.icon aria-hidden />
                      {door.name}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Task>
  );
}

/** The drills that fit, the longest first. */
export function drillsFor(words: string, minutes: number, goalie: boolean) {
  const wanted = words.trim().toLowerCase();
  return summaries
    .flatMap((drill, i) =>
      drill &&
      drill.minutes <= minutes &&
      (wanted
        ? drill.title.toLowerCase().includes(wanted)
        : !goalie || drill.goalie)
        ? [{ i, title: drill.title, minutes: drill.minutes }]
        : [],
    )
    .sort((a, b) => b.minutes - a.minutes);
}
