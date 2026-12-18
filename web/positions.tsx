import { useState } from "react";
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
import { LineDiagram } from "./brand";
import type { ProfileContext } from "./client";
import { ProfileForm, ProfileFormStyles } from "./profile-form";
import { Segmented } from "./team/segmented";
import { Button, SelectField, toast } from "./ui";
import { useTabletUp } from "./use-tablet-up";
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
const empty: Ranking = { C: null, W: null, D: null };

type Submission = { kind: "goalie" } | ({ kind: "skater" } & Ranking);
type Preference = {
  kind: PlayerKind | null;
  ranking: Ranking | null;
  guild: string;
  sheet?: boolean;
  save: (choice: Submission) => Promise<void>;
};

export function RankEditor({
  kind,
  ranking,
  guild,
  sheet,
  save,
  onClose,
}: Preference & { onClose: () => void }) {
  const [role, setRole] = useState(kind);
  const [choices, setChoices] = useState(ranking ?? empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const dirty =
    role !== kind ||
    (role === "skater" &&
      SKATER_POSITIONS.some(
        (position) => choices[position] !== (ranking ?? empty)[position],
      ));
  const answer: Submission | null =
    role === "goalie"
      ? { kind: role }
      : role === "skater"
        ? { kind: role, ...choices }
        : null;
  let problem = "";
  if (answer) {
    try {
      validatePositions(answer);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      problem = error.message;
    }
  }
  const submit = async () => {
    if (!answer || problem || busy || !dirty) return;
    setBusy(true);
    setError(undefined);
    try {
      await save(answer);
      onClose();
    } catch (error) {
      setError(
        error instanceof Error ? error : new Error("Couldn’t save positions."),
      );
      setBusy(false);
    }
  };
  return (
    <ProfileForm
      title="Positions"
      sheet={sheet}
      busy={busy}
      disabled={!answer || !dirty || !!problem}
      onSave={() => void submit()}
      onClose={onClose}
    >
      <Segmented label="Plays" fill hideLabel>
        {PLAYER_KINDS.map((value) => (
          <Button
            key={value}
            disabled={busy}
            aria-pressed={role === value}
            onClick={() => {
              setRole(value);
              setError(undefined);
            }}
          >
            {PLAYER_KIND_NAMES[value]}
          </Button>
        ))}
      </Segmented>
      {role === "skater" && (
        <div className="member-ranks">
          {SKATER_POSITIONS.map((position) => (
            <SelectField
              key={position}
              label={POSITION_NAMES[position]}
              value={choices[position]?.toString() ?? NONE}
              options={OPTIONS}
              required
              disabled={busy}
              onValueChange={(value) => {
                setChoices({
                  ...choices,
                  [position]: value === NONE ? null : Number(value),
                });
                setError(undefined);
              }}
            />
          ))}
        </div>
      )}
      {dirty && problem && (
        <p className="field-error" role="status">
          {problem}
        </p>
      )}
      {error && (
        <WriteError
          error={error}
          guild={guild}
          reset={() => setError(undefined)}
        />
      )}
    </ProfileForm>
  );
}

function RankSummary({ kind, ranking }: Pick<Preference, "kind" | "ranking">) {
  if (kind === "goalie")
    return (
      <div className="member-positions">
        <LineDiagram position="G" />
        <b>{POSITION_NAMES.G}</b>
      </div>
    );
  if (!ranking)
    return <p>{kind === "skater" ? "Skater" : "No positions set."}</p>;
  const first = SKATER_POSITIONS.find((position) => ranking[position] === 1);
  const byRank = (position: SkaterPosition) =>
    ranking[position] ?? Number.POSITIVE_INFINITY;
  return (
    <div className="member-positions">
      <LineDiagram position={first} />
      <dl>
        {[...SKATER_POSITIONS]
          .sort((a, b) => byRank(a) - byRank(b))
          .map((position) => {
            const rank = ranking[position];
            return (
              <div key={position} data-first={rank === 1 || undefined}>
                <dt>{POSITION_NAMES[position]}</dt>
                <dd>{rank ? RANK_WORDS[rank - 1] : "No"}</dd>
              </div>
            );
          })}
      </dl>
    </div>
  );
}

/** One editor for the self-only profile and Stride. Switching roles is a draft until Save. */
export function PositionPreference(props: Preference) {
  const [editing, setEditing] = useState(false);
  return (
    <section className="member-preference">
      <ProfileFormStyles />
      <div className="preference-heading">
        <h2>Positions</h2>
        <Button aria-label="Edit positions" onClick={() => setEditing(true)}>
          Edit
        </Button>
      </div>
      <RankSummary kind={props.kind} ranking={props.ranking} />
      {editing && <RankEditor {...props} onClose={() => setEditing(false)} />}
    </section>
  );
}

export function PositionsPanel({
  data,
  kind,
  ranking,
}: {
  data: ProfileContext;
  kind: PlayerKind | null;
  ranking: Ranking | null;
}) {
  const write = useWrite(data.guildId, data.csrf, "team");
  const sheet = !useTabletUp();
  return (
    <PositionPreference
      guild={data.guildId}
      sheet={sheet}
      kind={kind}
      ranking={ranking}
      save={async (positions) => {
        await write.mutateAsync(
          { action: "positions", positions },
          { onSuccess: () => toast("Positions saved.") },
        );
      }}
    />
  );
}
