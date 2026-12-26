import { Link, useSearch } from "@tanstack/react-router";
import { useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import { sampleTime } from "../../../../src/team/coaching/time";
import type { VideoJob } from "../../../../src/team/coaching/video-api";
import { post } from "../../../client";
import { plural, stamp } from "../../../team/format";
import { scopedSearch } from "../../../workspace";
import { rallyReview } from "../card";
import { clock } from "../data";
import { type Desk, failure, path } from "./api";
import { Relay } from "./relay";
import { levels, outcome } from "./status";

export const inProgress = (job: Pick<VideoJob, "state">) =>
  job.state === "running" || job.state === "reserved";

function coverageSummary({
  coverage,
  clips,
  seen,
  additionalReviews,
}: VideoJob) {
  if (!coverage) return null;
  const observations = plural(seen, "observation");
  const upTo = coverage.cut !== undefined && (
    <span>Film seen up to {clock(coverage.cut)}</span>
  );
  if (additionalReviews !== undefined)
    return (
      <span>
        {plural(additionalReviews, "additional clip")} reviewed · {observations}
      </span>
    );
  if (!coverage.screening)
    return (
      <>
        <span>
          {clock(coverage.seconds)} sampled · {plural(clips, "clip")} ·{" "}
          {observations}
        </span>
        {upTo}
      </>
    );
  const { frames, reviewed, reviewedSeconds } = coverage.screening;
  const span = coverage.seconds;
  const duration =
    span >= 60 && span % 60 === 0
      ? `${span / 60} min`
      : sampleTime(span * 1000);
  return (
    <>
      <span>{frames > 0 ? `${duration} screened` : "No video screened"}</span>
      <span>
        {coverage.offered === undefined
          ? plural(reviewed, "clip")
          : `${reviewed} of ${plural(coverage.offered, "clip")}`}{" "}
        reviewed
        {reviewed > 0 && ` (${sampleTime(reviewedSeconds * 1000)})`} ·{" "}
        {observations}
      </span>
      {upTo}
    </>
  );
}

function Summary({ job }: { job: VideoJob }) {
  return (
    <>
      <span className="hv-job-info">
        <span>{stamp(job.startsAt, Date.now() / 1000)} PT</span>
        <span>{job.goalieCamera ? "Behind the net" : levels[job.level]}</span>
      </span>
      {job.replayOnly && <span>Replay only</span>}
      {coverageSummary(job)}
      {job.error && job.state !== "uncertain" && (
        <span className="hv-issue">{job.error}</span>
      )}
    </>
  );
}

/** Where an analysis is read, once it can be. */
export function placeOfJob(job: VideoJob, data: Desk["data"]) {
  if (job.replayOnly && data.replays?.some((r) => r.id === `game-${job.id}`))
    return { section: "replays" as const, game: `game-${job.id}` };
  if (job.state !== "complete") return;
  if (job.goalieCamera) {
    if (!job.gameId && !job.cameraSessionId) return;
    return {
      section: "camera" as const,
      ...(job.cameraSessionId
        ? { detail: job.cameraSessionId }
        : { game: job.gameId ?? undefined }),
    };
  }
  const game = job.gameId ?? job.id;
  const review = rallyReview(data, game, job.gameId === null);
  return review && { section: review.section, game };
}

export function History({ desk }: { desk: Desk }) {
  const {
    guild,
    data,
    options: { jobs },
    busy,
    lock,
    refresh,
  } = desk;
  const search = useSearch({ strict: false });
  const [selected, select] = useState<{
    id: string;
    title: string;
    replayOnly?: boolean;
  }>();
  const [error, fail] = useState<Error>();
  const sending = useRef(false);
  const corrections = data.corrections ?? [];
  function open(job: VideoJob) {
    const place = placeOfJob(job, data);
    if (!place) return;
    return (
      <Link
        to="/apps/gameday/team/$view"
        params={{ view: "hone" }}
        search={scopedSearch(search, guild, { team: data.team, ...place })}
      />
    );
  }
  async function withdraw() {
    if (busy || sending.current || !selected) return;
    sending.current = true;
    lock(true);
    fail(undefined);
    try {
      const reply = await post<{ ok: true }>(path, guild, data.csrf, {
        team: data.team,
        action: "withdraw",
        id: selected.id,
      });
      if (reply.ok !== true) throw new Error();
      select(undefined);
      refresh();
    } catch (e) {
      fail(
        failure(e, "Couldn’t withdraw this review. Check analysis history."),
      );
    } finally {
      lock(false);
      sending.current = false;
    }
  }
  function button(id: string, title: string, replayOnly?: boolean) {
    return (
      <Button
        variant="quiet"
        disabled={busy}
        onClick={() => {
          fail(undefined);
          select({ id, title, replayOnly });
        }}
      >
        Withdraw
      </Button>
    );
  }
  return (
    <>
      {!!corrections.length && (
        <section className="hv-stack">
          <h2>Reported mismatches</h2>
          <RowList label="Reported mismatches" cells={{ action: true }}>
            {corrections.map((c) => (
              <ListRow
                key={JSON.stringify([c.job, c.id])}
                item={JSON.stringify([c.job, c.id])}
                name={`${c.player} · ${printLabel(printKey(c.number, c.color))}`}
                meta={stamp(c.at, Date.now() / 1000)}
                action={button(
                  c.job,
                  [
                    jobs.find((j) => j.id === c.job)?.title,
                    stamp(c.at, Date.now() / 1000),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                )}
              />
            ))}
          </RowList>
        </section>
      )}
      <section className="hv-stack hv-past">
        <h2>Analysis history</h2>
        {jobs.length ? (
          <RowList
            label="Analysis history"
            cells={{ action: true, badge: true }}
          >
            {jobs.map((j) => (
              <ListRow
                key={j.id}
                item={j.id}
                name={j.title}
                open={open(j)}
                className="hv-job"
                meta={<Summary job={j} />}
                badge={
                  j.state === "complete" &&
                  !j.partial &&
                  (j.coverage?.screening || j.additionalReviews !== undefined)
                    ? undefined
                    : outcome(j, <Relay />)
                }
                action={
                  j.state === "complete" || j.replayOnly
                    ? button(
                        j.id,
                        [j.title, stamp(j.startsAt, Date.now() / 1000)].join(
                          " · ",
                        ),
                        j.replayOnly,
                      )
                    : undefined
                }
              />
            ))}
          </RowList>
        ) : (
          <Empty>No reviews yet.</Empty>
        )}
      </section>
      {selected && (
        <ConfirmDialog
          title={
            selected.replayOnly
              ? "Withdraw this replay?"
              : "Withdraw this review?"
          }
          confirm={selected.replayOnly ? "Withdraw replay" : "Withdraw review"}
          tone="danger"
          busy={busy}
          onClose={() => select(undefined)}
          onConfirm={withdraw}
          error={error}
        >
          <p>{selected.title}</p>
          <p>
            {selected.replayOnly
              ? "This removes the recording for everyone."
              : "This removes the replay and video findings for everyone. Official results stay."}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
