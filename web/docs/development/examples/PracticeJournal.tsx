import { JumpList, ScrollArea, SkipLink } from "@sharpen/ui";
import { useId } from "react";

const drills = [
  ["Start", "Warm-up", "Inside edges", "Outside edges", "Crossovers", "Stops"],
  [
    "Skills",
    "Puck control",
    "Forehand",
    "Backhand",
    "Saucer passes",
    "Wrist shots",
  ],
  [
    "Game",
    "Small teams",
    "Two on one",
    "Breakouts",
    "Three on three",
    "Scrimmage",
  ],
] as const;

export default function PracticeJournal() {
  const id = useId();
  const items = drills.map(([label]) => ({ id: `${id}-${label}`, label }));
  return (
    <>
      <SkipLink to={id}>Skip drills</SkipLink>
      <ScrollArea
        label="Practice order"
        header={<JumpList label="Drill groups" items={items} />}
        footer={
          <p tabIndex={-1} id={id}>
            Finish at the center circle.
          </p>
        }
      >
        <div className="stack">
          {drills.map(([group, title, ...exercises]) => (
            <section className="stack" key={group}>
              <h3 id={`${id}-${group}`} tabIndex={-1}>
                {title}
              </h3>
              {exercises.map((name) => (
                <p key={name}>{name}</p>
              ))}
            </section>
          ))}
        </div>
      </ScrollArea>
    </>
  );
}
