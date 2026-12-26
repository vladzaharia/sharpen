import { useState } from "react";
import { Avatar } from "../../../packages/ui/src/avatar";
import { Fault } from "../../../packages/ui/src/fault";
import { Group } from "../../../packages/ui/src/group";
import {
  JOIN_ACCEPT,
  JOIN_DECLINE,
  JOIN_HEADING,
  JOIN_NO_NAME,
} from "../../../src/copy";
import { PersonField } from "../../shell/pick-person";
import { Styles } from "../../shell/styles";
import { Button } from "../../ui";
import { askedWhen, type useJoinAsks } from "../join-requests";
import css from "./asked.css?url";

/** The requests to join, over the list of people. Only a manager sees them. */
export function AskedToJoin({
  asks,
  timeZone,
}: {
  asks: ReturnType<typeof useJoinAsks>;
  timeZone: string;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  if (!asks.rows.length) return null;
  return (
    <Group
      className="office-asked"
      name={JOIN_HEADING}
      fact={asks.waiting || undefined}
    >
      <Styles href={css} />
      <ul>
        {asks.rows.map((ask) => (
          <Fault
            key={ask.id}
            name={ask.name}
            since={`${ask.teamName}, ${askedWhen(ask.askedAt, timeZone).replace(/^Today/, "today")}`}
            sign={<Avatar name={ask.name} src={ask.avatar} size={34} />}
            resolved={asks.said(ask.id)}
            action={
              <>
                <PersonField
                  label={`Roster name for ${ask.name}`}
                  hideLabel
                  empty={JOIN_NO_NAME}
                  none={JOIN_NO_NAME}
                  value={names[ask.id] ?? ""}
                  error={asks
                    .refused(ask.id, names[ask.id])
                    ?.replace(/\.$/, "")}
                  onChange={(value) =>
                    setNames((before) => ({ ...before, [ask.id]: value }))
                  }
                  people={(ask.roster ?? []).map((entry) => ({
                    id: entry.ref,
                    name: entry.name,
                    number: entry.number,
                  }))}
                />
                <Button
                  disabled={asks.busy === ask.id}
                  onClick={() => void asks.answer(ask, true, names[ask.id])}
                >
                  {JOIN_ACCEPT}
                </Button>
                <Button
                  disabled={asks.busy === ask.id}
                  onClick={() => void asks.answer(ask, false)}
                >
                  {JOIN_DECLINE}
                </Button>
              </>
            }
          />
        ))}
      </ul>
    </Group>
  );
}
