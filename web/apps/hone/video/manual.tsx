import { useId } from "react";
import { DateField, Field, TextField } from "../../../../packages/ui/src";
import type { VideoOptions } from "../../../../src/team/coaching/video-api";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { Styles } from "../../../shell/styles";
import css from "./kits.css?url";
import type { Draft, Edit } from "./model";

export function Manual({
  draft,
  edit,
  teams,
}: {
  draft: Draft;
  edit: Edit;
  teams: VideoOptions["teams"];
}) {
  const list = useId();
  const change = (fields: Partial<Draft>) =>
    edit({
      ...fields,
      kitsConfirmed: false,
      colors: {
        home:
          fields.home === undefined
            ? draft.colors.home
            : { primary: "", secondary: "" },
        away:
          fields.away === undefined
            ? draft.colors.away
            : { primary: "", secondary: "" },
      },
    });
  return (
    <div className="hone-kits kt-byhand">
      <Styles href={css} />
      <div className="kt-teams">
        <TextField
          required
          label="Home team"
          maxLength={120}
          list={list}
          value={draft.home}
          onChange={(e) => change({ home: e.currentTarget.value })}
        />
        <TextField
          required
          label="Away team"
          maxLength={120}
          list={list}
          value={draft.away}
          onChange={(e) => change({ away: e.currentTarget.value })}
        />
      </div>
      <datalist id={list}>
        {teams.map((t) => (
          <option key={t.id} value={t.name} />
        ))}
      </datalist>
      <div className="kt-when">
        <DateField
          label="Game date"
          value={draft.date}
          onValueChange={(date) => change({ date })}
          required
        />
        <DateField
          label="Start · Pacific"
          type="time"
          date={draft.date}
          value={draft.time}
          timeZone={DEFAULT_TIMEZONE}
          onValueChange={(time) => change({ time })}
          required
        />
        <Field label="Minutes">
          <input
            type="number"
            min={1}
            max={180}
            required
            value={draft.minutes}
            onChange={(e) => change({ minutes: e.currentTarget.value })}
          />
        </Field>
      </div>
    </div>
  );
}
