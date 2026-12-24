import { ArrowRight, Play } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  Empty,
  Field,
  ListRow,
  Options,
  RowList,
} from "../../../../packages/ui/src";
import {
  clipSources,
  lessons,
  recordingDates,
} from "../../../../src/team/coaching/practice-reads";
import { forGame } from "../../../../src/team/coaching/reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { previewDrill } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { dayLabel, plural } from "../../../team/format";
import { clock, iceTime } from "../data";

import { DrillPreview } from "../lesson/preview";
import { observationTime } from "../review/model";
import type { Props } from "./types";

export function Video(props: Props & { heading: ReactNode }) {
  const { data, staff, go, examples, filters, change } = props;
  const choices = clipSources(data, staff);
  const selected = filters.subject
    ? choices.find((p) => p.id === filters.subject)
    : choices[0];
  const moments =
    selected?.findings
      .flatMap((f) =>
        f.games.flatMap((game) =>
          game.clips.map((c) => ({ game, c, key: f.key })),
        ),
      )
      .sort((a, b) => b.game.at - a.game.at || a.c.at - b.c.at) ?? [];
  const dates = [
    ...new Map(moments.map(({ game }) => [game.id, game])).values(),
  ];
  const when = recordingDates(dates.map((d) => d.at));
  const current = filters.game
    ? dates.find((d) => d.id === filters.game)
    : dates[0];
  const clips = moments.filter((m) => m.game.id === current?.id);
  const findings =
    selected && current && selected.subject.kind !== "scout"
      ? forGame(selected.findings, current.id)
      : [];
  const reads = findings.filter((f) => clips.some((c) => c.key === f.key));
  const drills = new Map<string, ReturnType<typeof lessons>[number]>();
  for (const pick of lessons(reads)) {
    const id = pick.setup.i + pick.setup.detail;
    if (!drills.has(id)) drills.set(id, pick);
  }

  if (!selected || !current)
    return (
      <>
        {props.heading}
        <Empty
          action={<Button onClick={() => change({})}>Show recordings</Button>}
        >
          Recording unavailable.
        </Empty>
      </>
    );
  const replay =
    selected.subject.kind === "scout"
      ? undefined
      : data.replays?.find((g) => g.game === current.id);
  const faceoff = recordingDates((data.replays ?? []).map((g) => g.startsAt));
  const review = selected.reviews?.find((r) => r.gameId === current.id);
  return (
    <div className="hl-video hp-stack">
      <div className="hl-report-head">
        {props.heading}
        <div className="hp-fields hl-filters">
          {choices.length > 1 ? (
            <Field label="View">
              <Options
                options={choices.map((s) => ({ id: s.id, name: s.label }))}
                value={selected.id}
                onChange={(e) => change({ subject: e.currentTarget.value })}
              />
            </Field>
          ) : selected.subject.kind === "personal" ? null : (
            <strong>{selected.label}</strong>
          )}
          {dates.length > 1 && (
            <Field label="Recording">
              <Options
                options={dates.map((d) => ({
                  id: d.id,
                  name: `${when(d.at)} · ${d.title}`,
                }))}
                value={current.id}
                onChange={(e) =>
                  change({
                    subject: selected.id,
                    game: e.currentTarget.value,
                  })
                }
              />
            </Field>
          )}
        </div>
      </div>
      <div className={drills.size ? "hp-columns" : "hp-stack"}>
        <section className="hp-stack hp-sessions">
          {replay ? (
            <div className="hp-line">
              <div className="hl-opponent">
                <h3>{replay.opponent}</h3>
                <span className="hp-meta">
                  {faceoff(replay.startsAt)} · {clock(replay.seconds)}
                </span>
              </div>
              <Button
                variant="primary"
                aria-label={`Watch replay · ${faceoff(replay.startsAt)} · ${replay.opponent}`}
                onClick={() => go("replays", replay.id)}
              >
                <Play size={18} aria-hidden />
                Watch replay
              </Button>
            </div>
          ) : (
            dates.length === 1 && (
              <h2>
                {dayLabel(current.at, Date.now() / 1000)} · {current.title}
              </h2>
            )
          )}
          {review && (
            <div className="hp-line hl-film-review">
              <strong>
                {iceTime(review)}
                {review.role === "skater" &&
                  ` · ${plural(review.shifts, "shift")}`}
              </strong>
              <Button
                variant="quiet"
                onClick={() =>
                  go(
                    "review",
                    review.gameId,
                    staff ? review.personId : undefined,
                  )
                }
              >
                {staff ? "Player review" : "My review"}
                <ArrowRight size={16} aria-hidden />
              </Button>
            </div>
          )}
          {selected?.subject.kind === "team" && findings.length > 0 && (
            <div className="hp-line hl-film-review">
              <strong>{plural(findings.length, "finding")}</strong>
              <Button variant="quiet" onClick={() => go("team", current.id)}>
                Team findings
                <ArrowRight size={16} aria-hidden />
              </Button>
            </div>
          )}

          <RowList
            label={plural(clips.length, "clip")}
            cells={{ lead: true, last: true }}
          >
            {clips.map(({ key, c, game }) => (
              <ListRow
                key={key + c.id}
                item={key + c.id}
                lead={
                  <strong className="hl-timestamp">
                    {observationTime(c.at)}
                  </strong>
                }
                name={topics[key].name}
                meta={`${teaching(key, c.matched)} · ${c.angle === "goalie" ? "Goalie view" : "Rink view"}`}
                open={
                  <button
                    type="button"
                    aria-label={`Watch ${observationTime(c.at)} · ${topics[key].name} · ${teaching(key, c.matched)}`}
                    onClick={() =>
                      examples({
                        name: "film",
                        subject:
                          selected.subject.kind === "team"
                            ? { kind: "team", group: true }
                            : selected.subject,
                        key,
                        game: game.id,
                        watch: c.id,
                      })
                    }
                  />
                }
              />
            ))}
          </RowList>
        </section>
        {drills.size > 0 && (
          <section className="hp-stack hp-sessions">
            <h2>Drills from this game</h2>
            <RowList
              label="Drills from this game"
              cells={{ lead: true, last: true }}
              className="hone-picks"
            >
              {[...drills.values()].map(({ setup, f }) => {
                const x = previewDrill(setup.i, setup);
                if (!x) return null;
                return (
                  <ListRow
                    key={f.key}
                    item={f.key}
                    lead={<DrillPreview x={x} />}
                    name={x.title}
                    meta={[
                      topics[f.key].name,
                      `${x.minutes} min`,
                      x.players,
                      setup.net && goaliePace(setup.i),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    open={
                      <button
                        type="button"
                        onClick={() => go(setup.i, setup.detail)}
                      />
                    }
                  />
                );
              })}
            </RowList>
          </section>
        )}
      </div>
    </div>
  );
}
