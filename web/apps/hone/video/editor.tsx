import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  DescriptionList,
  Form,
  InFlight,
  KeyValue,
  Progress,
  Segmented,
} from "../../../../packages/ui/src";
import { stamp } from "../../../team/format";
import { Failure } from "../../../ui";
import type { Desk } from "./api";
import { money, Price } from "./costs";
import { Manual } from "./manual";
import type { Edit, Target } from "./model";
import { useOrder } from "./order";
import { Sources } from "./sources";
import { PlayerLinks, Uniforms } from "./uniforms";

const outcome = {
  started: "Started",
  existing: "Already requested",
  unknown: "Check history",
  skipped: "Not started",
};

export function Editor({ desk, targets }: { desk: Desk; targets: Target[] }) {
  const { data, options, busy } = desk;
  const {
    reviews,
    transfer,
    edit,
    quote,
    run,
    close,
    cancel,
    offers,
    error,
    outcomes,
    stage,
    progress,
  } = useOrder(desk, targets);
  const [confirm, ask] = useState<number | null>(null);
  const first = reviews[0];
  if (!first) return null;
  const upload = transfer > 0;
  return (
    <>
      <Form
        className="hv-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (upload) ask(transfer);
          else void quote();
        }}
      >
        <fieldset className="hv-stack" disabled={busy}>
          <legend className="sr-only">Review settings</legend>
          {!first.target.game && (
            <Segmented
              label="Scouting depth"
              value={first.draft.level}
              options={[
                { value: "medium", label: "Medium" },
                { value: "deep", label: "Deep" },
              ]}
              onValueChange={(level) =>
                edit({ level: level === "deep" ? "deep" : "medium" })
              }
            />
          )}
          {reviews.map((r) => {
            const { draft, target } = r;
            const { game, recent } = target;
            const change: Edit = (fields) => edit(fields, r);
            return (
              <div
                key={recent?.key ?? game?.id ?? "manual"}
                className="hv-stack"
              >
                {recent ? (
                  <div className="hv-stack hv-rule">
                    <h2>
                      {recent.homeName} vs {recent.awayName}
                    </h2>
                    <p className="hv-meta">
                      {stamp(recent.startsAt)} PT · {recent.minutes} min ·{" "}
                      {recent.rink}
                    </p>
                  </div>
                ) : (
                  !game && (
                    <Manual draft={draft} edit={change} teams={options.teams} />
                  )
                )}
                <Sources
                  draft={draft}
                  target={target}
                  options={options}
                  edit={change}
                  batch={reviews.length > 1}
                />
                <Uniforms
                  draft={draft}
                  edit={change}
                  team={data.name}
                  game={game}
                  ours={options.colors}
                />
                {game && (
                  <PlayerLinks
                    roster={data.practice.roster}
                    draft={draft}
                    edit={change}
                    game={game}
                  />
                )}
              </div>
            );
          })}
          <Button type="submit" variant="primary" disabled={busy}>
            {upload ? "Upload and check cost" : "Check cost"}
          </Button>
        </fieldset>
        {stage === "quote" && (
          <>
            {progress !== undefined ? (
              <Progress label="Uploading" value={progress} />
            ) : (
              <InFlight>Checking video and cost</InFlight>
            )}
            <Button variant="quiet" onClick={cancel}>
              Cancel
            </Button>
          </>
        )}
      </Form>
      {upload && confirm === transfer && !busy && (
        <ConfirmDialog
          title={`Upload for ${money(transfer)} USD?`}
          confirm="Upload"
          onClose={() => ask(null)}
          onConfirm={() => {
            ask(null);
            void quote();
          }}
        >
          Review the analysis cost separately.
        </ConfirmDialog>
      )}
      {error && <Failure error={error} />}
      {outcomes.length > 0 && (
        <div role="status">
          <DescriptionList>
            {outcomes.map((result) => (
              <KeyValue key={result.title} label={result.title}>
                {outcome[result.status]}
              </KeyValue>
            ))}
          </DescriptionList>
        </div>
      )}
      {offers.length > 0 && (
        <Price offers={offers} busy={busy} close={close} run={run} />
      )}
    </>
  );
}
