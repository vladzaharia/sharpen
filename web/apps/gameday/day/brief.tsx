import { Link, useSearch } from "@tanstack/react-router";
import { Binoculars, Maximize } from "lucide-react";
import { useState } from "react";
import {
  Actions,
  Foot,
  Group,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { Slab } from "../../../../packages/ui/src/slab";
import { SCOUTING } from "../../../../src/copy";
import { benchCall, count } from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Styles } from "../../../shell/styles";
import { scopedSearch } from "../../../workspace";
import { DrillPreview } from "../../hone/lesson/preview";
import { role } from "../../hone/prep-words";
import { drillFor } from "../../hone/training-choice";
import styles from "../brief.css?url";
import { type JobOf, useDay } from "./context";
import { ACTION, inAction, LaterAction, TabAction } from "./parts";
import { Tonight } from "./tonight";

/** Whose cue it is, short enough to stand beside the others. */
const WHO = [
  [/goalie/i, "Goalie"],
  [/forecheck/i, "Forecheck"],
  [/defen/i, "Defense"],
  [/wing/i, "Wing"],
  [/center/i, "Center"],
  [/carrier/i, "Carrier"],
] as const;
const whose = ({ key }: Finding) => {
  const all = role(key) ?? "";
  return WHO.find(([words]) => words.test(all))?.[1] ?? all;
};

/** Hone's page for the game, at what is said before it or on the bench. */
function Prep({ phase, big }: { phase: "before" | "bench"; big?: boolean }) {
  const { guild, home } = useDay();
  const search = useSearch({ strict: false });
  return (
    <Link
      className={
        big
          ? buttonClass({ variant: "primary", size: "big", wide: true })
          : ACTION
      }
      to="/apps/gameday/team/$view"
      params={{ view: "hone" }}
      search={scopedSearch(search, guild, {
        team: home.team.id,
        section: "prep",
        phase,
      })}
    >
      {big ? (
        <>
          <Maximize aria-hidden />
          Full screen
        </>
      ) : (
        inAction(<Binoculars aria-hidden />, SCOUTING)
      )}
    </Link>
  );
}

/** The play a cue belongs to, drawn from above. */
function Play({ cue }: { cue: Finding }) {
  const play = drillFor(cue.key)?.x;
  return play && <DrillPreview x={play} />;
}

/** The one habit to take to the bench, the play it belongs to and the words for it. */
export function BriefBody({ job, turn }: { job: JobOf<"brief">; turn: Turn }) {
  const { cues, game } = job;
  const [chosen, choose] = useState<string>();
  const cue = cues.find(({ key }) => key === chosen) ?? cues[0];
  if (!cue) return null;
  const { name, right } = topics[cue.key];
  const people = [...new Set(cues.map(whose))].filter(Boolean);
  return (
    <>
      <Styles href={styles} />
      <figure className="rally-brief__play">
        <Play cue={cue} />
        <figcaption>
          {name}, {count(cue)}
        </figcaption>
      </figure>
      <div className="rally-brief__words" aria-live="polite">
        <Poster cap={0.078} lines={[right]} />
        <p>{benchCall(cue.key)}</p>
      </div>
      <Foot className="rally-day__foot">
        {people.length > 1 && (
          <div className="rally-brief__who">
            <Slab
              label="Whose cue"
              value={whose(cue)}
              options={people.map((value) => ({ value, label: value }))}
              onChange={(value) =>
                choose(cues.find((one) => whose(one) === value)?.key)
              }
            />
          </div>
        )}
        <Prep phase="bench" big />
        <Actions>
          <Prep phase="before" />
          <TabAction game={game} tab="lineup" words="Our lines" />
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Tonight
        of={job.id}
        first="watch"
        above={
          <Group name="Cues" fact={String(cues.length)}>
            <RowList
              label="Cues"
              className="rally-brief__cues"
              cells={{ lead: true, fact: true }}
            >
              {cues.map((one) => (
                <ListRow
                  key={one.key}
                  item={one.key}
                  lead={<Play cue={one} />}
                  name={topics[one.key].right}
                  meta={whose(one)}
                  fact={count(one)}
                  open={
                    <button
                      type="button"
                      aria-pressed={one === cue}
                      onClick={() => choose(one.key)}
                    />
                  }
                />
              ))}
            </RowList>
          </Group>
        }
      />
    </>
  );
}
