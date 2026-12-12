import { useId, useState } from "react";
import { PLAYER_KIND_NAMES, POSITION_NAMES, RANK_WORDS } from "../src/copy";
import { InputError } from "../src/errors";
import {
  PLAYER_KINDS,
  type PlayerKind,
  type Ranking,
  SKATER_POSITIONS,
  type SkaterPosition,
  validatePositions,
} from "../src/team/positions";
import type { ProfileContext } from "./client";
import { Button, Form, Panel, SelectField, toast } from "./ui";
import { useWrite } from "./use-write";
import { WriteError } from "./write-error";

const NONE = "no";
const OPTIONS = [
  ...RANK_WORDS.slice(0, SKATER_POSITIONS.length).map((label, at) => ({
    value: String(at + 1),
    label,
  })),
  { value: NONE, label: "No" },
];
const KINDS = PLAYER_KINDS.map((value) => ({
  value,
  label: PLAYER_KIND_NAMES[value],
}));
const toValue = (rank: number | null | undefined) =>
  rank ? String(rank) : rank === null ? NONE : "";

/** The member's own answer: Skater or Goalie, then a Skater's ranking, saved at once. */
export function PositionsPanel({
  data,
  kind,
  ranking,
}: {
  data: ProfileContext;
  kind: PlayerKind | null;
  ranking: Ranking | null;
}) {
  const form = useId();
  const saved = {
    kind: kind ?? "",
    ...Object.fromEntries(
      SKATER_POSITIONS.map((p) => [
        p,
        kind === "skater" ? toValue(ranking?.[p]) : "",
      ]),
    ),
  } as Record<SkaterPosition | "kind", string>;
  const [values, setValues] = useState(saved);
  const write = useWrite(data.guildId, data.csrf, "team");
  const skater = values.kind === "skater";
  const fields = skater
    ? (["kind", ...SKATER_POSITIONS] as const)
    : (["kind"] as const);
  const dirty = fields.some((f) => values[f] !== saved[f]);
  const positions = {
    kind: values.kind,
    ...Object.fromEntries(
      SKATER_POSITIONS.map((p) => [
        p,
        values[p] === NONE ? null : Number(values[p]),
      ]),
    ),
  };
  let problem = "";
  try {
    validatePositions(positions);
  } catch (error) {
    if (error instanceof InputError) problem = error.message;
  }
  const incomplete = fields.some((f) => !values[f]);
  async function save() {
    try {
      await write.mutateAsync({ action: "positions", positions });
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
        <div className="form-grid position-fields">
          <SelectField
            label="Plays"
            value={values.kind}
            options={KINDS}
            empty="Choose"
            required
            disabled={write.isPending}
            onValueChange={(value) => {
              setValues({ ...values, kind: value });
              write.reset();
            }}
          />
          {(skater ? SKATER_POSITIONS : []).map((position) => (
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
