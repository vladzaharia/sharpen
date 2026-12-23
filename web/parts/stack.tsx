import { Check, Snowflake, Users } from "lucide-react";
import { useState } from "react";
import { Block, type Leaving, Poster, Stack } from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import type { States } from "./main";
import { crests, Foot, Framed, Main, Quiet, Sample, teams } from "./pages";

/** Everything that can happen to a list of jobs, by hand. */
function Changes() {
  const [jobs, setJobs] = useState([1, 2, 3, 4]);
  const [open, setOpen] = useState<string | null>("Job 1");
  const [leaving, setLeaving] = useState<Leaving>("done");
  const [pressed, setPressed] = useState(0);
  const drop = (job: number, how: Leaving) => {
    setLeaving(how);
    setJobs((all) => all.filter((one) => one !== job));
  };
  const paints: Paint[] = ["accent", teams.barn, teams.deep, "snow", "trouble"];
  return (
    <>
      <div className="actions">
        <button
          type="button"
          className="button"
          onClick={() => setJobs((all) => [...all, Math.max(0, ...all) + 1])}
        >
          New job
        </button>
        <button
          type="button"
          className="button"
          onClick={() => drop(jobs.at(-1) ?? 0, "withdrawn")}
        >
          Take the last away
        </button>
        <button
          type="button"
          className="button"
          onClick={() =>
            drop(
              jobs.find((job) => `Job ${job}` === open) ?? jobs[0] ?? 0,
              "withdrawn",
            )
          }
        >
          Take the open one away
        </button>
      </div>
      <Framed>
        <Stack label="Changes" open={open} onOpen={setOpen} leaving={leaving}>
          {jobs.map((job) => (
            <Block
              key={job}
              id={`Job ${job}`}
              paint={paints[(job - 1) % paints.length] ?? "accent"}
              shut={{ sign: <Users />, name: `Job ${job}`, fact: "Waits" }}
              opened={{ sign: <Users />, name: `Job ${job}`, fact: "Now" }}
              heading="h3"
            >
              <Poster lines={[`Job ${job}`]} />
              <Foot>
                <Main
                  onClick={() => {
                    drop(job, "done");
                    setOpen(`Job ${jobs.find((other) => other !== job) ?? ""}`);
                  }}
                >
                  Finish {job}
                </Main>
                <Quiet
                  acts={[
                    [
                      <Check key="s" />,
                      `Press ${pressed}`,
                      () => setPressed(pressed + 1),
                    ],
                    [
                      <Snowflake key="s" />,
                      "Later",
                      () => {
                        const rest = jobs.filter((other) => other !== job);
                        setJobs([...rest, job]);
                        setOpen(`Job ${rest[0] ?? job}`);
                      },
                    ],
                  ]}
                />
              </Foot>
            </Block>
          ))}
        </Stack>
      </Framed>
    </>
  );
}

export const states: States = {
  Changes,
  "One pinned, one with a picture": () => (
    <Framed tall="784px">
      <Sample name="home" />
    </Framed>
  ),
  "All shut": () => (
    <Framed>
      <Stack label="All shut" open={null} onOpen={() => {}}>
        <Block
          id="goalie"
          paint="trouble"
          shut={{ sign: <Users />, name: "No goalie", fact: "8 min" }}
        >
          <Poster lines={["No goalie"]} />
        </Block>
        <Block
          id="barn"
          paint={teams.barn}
          shut={{ sign: crests.barn, name: "Can you sub?", fact: "Sun 7:15" }}
        >
          <Poster lines={["Can you", "sub?"]} />
        </Block>
        <Block
          id="cues"
          paint={teams.owls}
          quiet
          shut={{
            sign: crests.owls,
            name: "Bench cues for the second period",
            fact: "4",
          }}
        >
          <Poster lines={["Cues"]} />
        </Block>
        <Block
          id="roll"
          paint="snow"
          shut={{ sign: <Check />, name: "Roll call", fact: "6 of 11" }}
        >
          <Poster lines={["6 of 11"]} />
        </Block>
      </Stack>
    </Framed>
  ),
  "One job": () => (
    <Framed tall="420px">
      <Stack label="One job" open="clean" onOpen={() => {}}>
        <Block
          id="clean"
          paint="snow"
          shut={{ sign: <Check />, name: "Nothing left" }}
        >
          <Poster lines={["Clean", "sheet"]} />
        </Block>
      </Stack>
    </Framed>
  ),
  "Two in trouble": () => (
    <Framed tall="420px">
      <Stack label="Two in trouble" open="ice" onOpen={() => {}}>
        <Block
          id="ice"
          paint="trouble"
          shut={{ sign: <Snowflake />, name: "Rink 2", fact: "8:10 PM" }}
        >
          <Poster lines={["Weather delay"]} />
        </Block>
        <Block
          id="goalie"
          paint="trouble"
          shut={{ sign: <Users />, name: "No goalie", fact: "8 min to ask" }}
        >
          <Poster lines={["No goalie"]} />
        </Block>
      </Stack>
    </Framed>
  ),
  "On its own": () => (
    <Framed>
      <Block
        id="own"
        paint={teams.hawks}
        shut={{ sign: crests.hawks, name: "Fog Hawks", fact: "Wed 23" }}
      >
        <Poster lines={["In or out?"]} />
      </Block>
    </Framed>
  ),
};
