import { Users } from "lucide-react";
import { useState } from "react";
import { Action, ListRow, RowList } from "../../../packages/ui/src";
import { count, unitOf } from "../../../src/team/coaching/reads";
import { topics } from "../../../src/team/coaching/topics";
import { Task } from "../../shell/side";
import { Ticks } from "./prep-ticks";
import { linesOf, type Read } from "./prep-words";
import type { Surface } from "./review/model";

/** Every line of ours with its own count for the open habit. */
export function Lines({ surface, read }: { surface: Surface; read: Read }) {
  const [shown, setShown] = useState(false);
  const { key } = read.finding;
  const lines = linesOf(surface.data, read);
  if (!lines.some((line) => line.found)) return null;
  const { name } = topics[key];
  return (
    <>
      <Action
        sign={<Users />}
        aria-label={`All lines · ${name}`}
        onClick={() => setShown(true)}
      >
        All lines
      </Action>
      {shown && (
        <Task title={name} onClose={() => setShown(false)}>
          <p className="hone-prep__of">{unitOf(key, 2)}</p>
          <RowList label="Lines" cells={{ fact: true }}>
            {lines.map(({ players, name, full, subject, found }) => (
              <ListRow
                key={players.join()}
                item={players.join()}
                name={name}
                meta={[full !== name && full, !found && "No observations"]
                  .filter(Boolean)
                  .join(" · ")}
                fact={
                  found && (
                    <>
                      <Ticks hits={found.hits} seen={found.seen} />{" "}
                      {count(found)}
                    </>
                  )
                }
                open={
                  found && (
                    <button
                      type="button"
                      onClick={() => {
                        setShown(false);
                        surface.open({
                          name: "film",
                          subject,
                          key,
                          game: read.game,
                        });
                      }}
                    />
                  )
                }
              />
            ))}
          </RowList>
        </Task>
      )}
    </>
  );
}
