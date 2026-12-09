import { useId, useState } from "react";
import { POSITION_NAMES, RANK_WORDS } from "../src/copy";
import { InputError } from "../src/errors";
import {
  POSITIONS,
  type Position,
  type Ranking,
  validateRanking,
} from "../src/team/positions";
import type { ProfileContext } from "./client";
import { Button, Form, Panel, SelectField, toast } from "./ui";
import { useWrite } from "./use-write";
import { WriteError } from "./write-error";

const NONE = "no";
const OPTIONS = [
  ...RANK_WORDS.map((label, at) => ({ value: String(at + 1), label })),
  { value: NONE, label: "No" },
];
const toValue = (rank: number | null | undefined) =>
  rank ? String(rank) : rank === null ? NONE : "";

/** The member's own ranking: one select per position, the whole ranking saved at once. */
export function PositionsPanel({
  data,
  ranking,
}: {
  data: ProfileContext;
  ranking: Ranking | null;
}) {
  const form = useId();
  const saved = Object.fromEntries(
    POSITIONS.map((p) => [p, toValue(ranking?.[p])]),
  ) as Record<Position, string>;
  const [values, setValues] = useState(saved);
  const write = useWrite(data.guildId, data.csrf, true);
  const dirty = POSITIONS.some((p) => values[p] !== saved[p]);
  let problem = "";
  try {
    validateRanking(
      Object.fromEntries(
        POSITIONS.map((p) => [p, values[p] === NONE ? null : values[p]]),
      ),
    );
  } catch (error) {
    if (error instanceof InputError) problem = error.message;
  }
  const incomplete = POSITIONS.some((p) => !values[p]);
  async function save() {
    try {
      await write.mutateAsync({
        action: "positions-save",
        profileId: data.profile.discord_id,
        positions: Object.fromEntries(
          POSITIONS.map((p) => [
            p,
            values[p] === NONE ? null : Number(values[p]),
          ]),
        ),
      });
      toast("Positions saved.");
    } catch {}
  }
  return (
    <Panel
      title="Positions"
      actions={
        <Button
          variant="primary"
          type="submit"
          form={form}
          disabled={write.isPending || !dirty || incomplete || Boolean(problem)}
        >
          Save
        </Button>
      }
    >
      <Form
        id={form}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="form-grid">
          {POSITIONS.map((position) => (
            <SelectField
              key={position}
              label={POSITION_NAMES[position]}
              value={values[position]}
              options={OPTIONS}
              empty="Choose"
              required
              disabled={write.isPending}
              onValueChange={(value) => {
                setValues({ ...values, [position]: value });
                write.reset();
              }}
            />
          ))}
        </div>
        <p className="field-error field-error--reserved" role="status">
          {!incomplete && dirty && problem}
        </p>
        {write.error && (
          <WriteError
            error={write.error}
            guild={data.guildId}
            reset={write.reset}
          />
        )}
      </Form>
    </Panel>
  );
}
