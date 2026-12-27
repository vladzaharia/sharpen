import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useState } from "react";
import { TextField } from "../../../packages/ui/src";
import { type CalendarRead, calendarKey } from "./data";
import { useRallyQueues } from "./queues";
import { rinksOf } from "./rinks-played";

/** Where it is played. The rinks the team knows from its calendar stand under the field, one press each. */
export function RinkField({
  label,
  guild,
  max,
  value,
  error,
  onValue,
}: {
  label: string;
  guild: string;
  max: number;
  value: string;
  error?: string | null;
  onValue: (value: string) => void;
}) {
  const client = useQueryClient();
  const { team, viewer } = useRallyQueues();
  // What the calendar has read already. The rows stay as they opened, so nothing moves under a thumb.
  const [rinks] = useState(() =>
    rinksOf(
      client
        .getQueriesData<CalendarRead>({
          queryKey: calendarKey(guild, team, viewer),
        })
        .flatMap(([, read]) => read?.games ?? []),
    ),
  );
  return (
    <div className="rally-entry__where">
      <TextField
        label={label}
        error={error}
        maxLength={max}
        autoComplete="off"
        value={value}
        onChange={(change) => onValue(change.target.value)}
      />
      {rinks.length > 0 && (
        <ul aria-label="Played at before">
          {rinks.map((rink) => (
            <li key={rink}>
              <button
                type="button"
                aria-pressed={rink === value.trim()}
                onClick={() => onValue(rink)}
              >
                {rink}
                {rink === value.trim() && <Check aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
