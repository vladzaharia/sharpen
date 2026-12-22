import { useNavigate } from "@tanstack/react-router";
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
import { features } from "../../../../src/credits/catalog";
import { RinkPlace } from "../../../rinks/place";
import { stamp } from "../../../team/format";
import { Failure } from "../../../ui";
import { useAccount, useClub } from "../cost-sheet";
import { CREDITS_TAB } from "../credits";
import { ReviewAnalysis } from "./analysis";
import type { Desk } from "./api";
import { Manual } from "./manual";
import type { Edit, Target } from "./model";
import { useOrder } from "./order";
import { Sources } from "./sources";
import { PlayerLinks, Uniforms } from "./uniforms";

export function Editor({ desk, targets }: { desk: Desk; targets: Target[] }) {
  const { data, options, busy } = desk;
  const {
    reviews,
    transfer,
    edit,
    check,
    run,
    close,
    cancel,
    analysis,
    error,
    outcomes,
    stage,
    progress,
  } = useOrder(desk, targets);
  const navigate = useNavigate();
  const team = data.team;
  const payer = analysis?.review.payer ?? "team";
  const paid = { guild: desk.guild, team, staff: true };
  const account = useAccount(paid, payer);
  const club = useClub(paid);
  const [confirm, ask] = useState<typeof reviews>();
  const first = reviews[0];
  if (!first) return null;
  const upload = transfer.length > 0;
  return (
    <>
      <Form
        className="hv-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (upload) ask(reviews);
          else void check();
        }}
      >
        <fieldset className="hv-stack" disabled={busy}>
          <legend className="sr-only">Review settings</legend>
          {first.target.game?.kind === "practice" && (
            <Segmented
              label="Practice review"
              value={first.draft.skills ? "skills" : "practice"}
              options={[
                { value: "practice", label: features.practice.name },
                { value: "skills", label: features.skills.name },
              ]}
              onValueChange={(level) => edit({ skills: level === "skills" })}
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
                      <RinkPlace rink={recent.rink} />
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
            {upload ? "Upload and check video" : "Check video"}
          </Button>
        </fieldset>
        {stage === "check" && (
          <>
            {progress !== undefined ? (
              <Progress label="Uploading" value={progress} />
            ) : (
              <InFlight>Checking video</InFlight>
            )}
            <Button variant="quiet" onClick={cancel}>
              Cancel
            </Button>
          </>
        )}
      </Form>
      {upload && confirm === reviews && !busy && (
        <ConfirmDialog
          title="Upload video?"
          confirm="Upload"
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            void check();
          }}
        >
          <p>{transfer.map(({ file }) => file.name).join(" · ")}</p>
        </ConfirmDialog>
      )}
      {error && <Failure error={error} />}
      {outcomes.length > 0 && (
        <div role="status">
          <DescriptionList>
            {outcomes.map((result) => (
              <KeyValue key={result.id} label={result.title}>
                {result.duplicate ? "Already requested" : "Started"}
              </KeyValue>
            ))}
          </DescriptionList>
        </div>
      )}
      {analysis && (
        <ReviewAnalysis
          analysis={analysis}
          busy={busy}
          close={close}
          run={run}
          account={account}
          club={club}
          credits={() =>
            void navigate({
              to: "/apps/gameday/team/$view",
              params: { view: "settings" },
              search: { guild: desk.guild, team, tab: CREDITS_TAB },
            })
          }
        />
      )}
    </>
  );
}
