import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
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
import { useSignal } from "../../../offline/signal";
import { RinkPlace } from "../../../rinks/place";
import { stamp } from "../../../team/format";
import { Failure } from "../../../ui";
import { scopedSearch } from "../../../workspace";
import { useAccount, useClub } from "../cost-sheet";
import { ReviewAnalysis } from "./analysis";
import type { Desk } from "./api";
import { placeOfJob } from "./history";
import { Manual } from "./manual";
import type { Edit, Target } from "./model";
import { useOrder } from "./order";
import { Sources } from "./sources";
import { StayUntilUp } from "./stay";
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
  const { on } = useSignal();
  const search = useSearch({ strict: false });
  const team = data.team;
  const payer = analysis?.review.payer ?? "team";
  const paid = { guild: desk.guild, team, staff: true };
  const account = useAccount(paid, payer);
  const club = useClub(paid);
  const [confirm, ask] = useState<typeof reviews>();
  // Checking shuts the form, so the button that asked has lost the keyboard
  // before the confirmation opens. It gets it back when that one closes.
  const submit = useRef<HTMLButtonElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current && !analysis && !busy)
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) submit.current?.focus();
      });
    if (!busy) shown.current = !!analysis;
  }, [analysis, busy]);
  const first = reviews[0];
  if (!first) return null;
  const upload = transfer.length > 0;
  // One game asked for before: its finished analysis, if this page can open it.
  const [asked, ...rest] = analysis?.items ?? [];
  const before =
    asked?.request.gameId && !rest.length
      ? options.jobs.find(
          (job) =>
            !job.goalieCamera &&
            job.gameId === asked.request.gameId &&
            job.level === asked.request.level &&
            placeOfJob(job, data),
        )
      : undefined;
  const place = before && placeOfJob(before, data);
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
                      {stamp(recent.startsAt, Date.now() / 1000)} PT ·{" "}
                      {recent.minutes} min · <RinkPlace rink={recent.rink} />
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
          <Button ref={submit} type="submit" variant="primary" disabled={busy}>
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
            {progress !== undefined && <StayUntilUp />}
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
          offline={!on}
          club={club}
          open={
            place &&
            (() => {
              close();
              void navigate({
                to: "/apps/gameday/team/$view",
                params: { view: "hone" },
                search: scopedSearch(search, desk.guild, { team, ...place }),
              });
            })
          }
          credits={() =>
            void navigate({
              to: "/apps/gameday",
              search: { guild: desk.guild, team, side: `credits/${team}` },
            })
          }
        />
      )}
    </>
  );
}
