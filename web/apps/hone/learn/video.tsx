import { ArrowRight, Play } from "lucide-react";
import {
  Button,
  Empty,
  Field,
  ListRow,
  Options,
  RowList,
} from "../../../../packages/ui/src";
import {
  lessons,
  profileKey,
  profiles,
  recordingDates,
} from "../../../../src/team/coaching/practice-reads";
import { forGame } from "../../../../src/team/coaching/reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { previewDrill } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { dayLabel, plural } from "../../../team/format";
import { clock, iceTime } from "../data";
import { ScrimmageList } from "../hub";
import { DrillPreview } from "../lesson/preview";
import { observationTime, type Subject } from "../review/model";
import type { Props } from "./types";

export function Video(props: Props) {
  const { data, staff, go, examples, filters, change } = props;
  const sources: {
    id: string;
    label: string;
    subject: Subject;
    findings: NonNullable<typeof data.evidence>["team"];
    reviews?: typeof data.reviews;
  }[] = profiles(data, staff).map((p) => ({
    ...p,
    id: profileKey(p),
    subject:
      p.subject.kind === "team" ? { kind: "team", group: true } : p.subject,
  }));
  if (staff)
    for (const scout of data.evidence?.scouts ?? []) {
      sources.push({
        id: `scout-${scout.id}`,
        label: scout.name,
        subject: { kind: "scout", id: scout.id },
        findings: scout.findings,
      });
    }
  const choices = sources.filter((p) =>
    p.findings.some((f) => f.games.some((g) => g.clips.length > 0)),
  );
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
  const games = data.replays ?? [];
  const faceoff = recordingDates(games.map((g) => g.startsAt));
  const single = games.length === 1 ? games[0] : undefined;
  const matching = single && single.game === current?.id;
  const review = matching
    ? selected?.reviews?.find((r) => r.gameId === single.game)
    : undefined;
  const archive = !!data.scrimmages?.sessions.length;
  const sourcesVisible = games.length > 0 || archive;
  const scouting = staff && (
    <div className="hp-actions">
      <Button onClick={() => go("scouting")}>Scouting</Button>
      {!!data.evidence?.matchups.length && (
        <Button onClick={() => go("matchups")}>Head to head</Button>
      )}
    </div>
  );
  return (
    <div
      className={
        sourcesVisible && (selected || filters.subject || filters.game)
          ? "hp-columns hl-video"
          : "hp-stack hl-video"
      }
    >
      {sourcesVisible && (
        <div className="hp-stack">
          {games.length > 0 && (
            <section className="hp-stack hp-sessions">
              <div className="hp-line">
                <h2>Game replays</h2>
                {games.length > 3 && (
                  <Button variant="quiet" onClick={() => go("replays")}>
                    View all {games.length}
                  </Button>
                )}
              </div>
              {single ? (
                <>
                  <div className="hp-line">
                    <div className="hl-opponent">
                      <h3>{single.opponent}</h3>
                      <span className="hp-meta">
                        {faceoff(single.startsAt)} · {clock(single.seconds)}
                      </span>
                    </div>
                    <Button
                      variant="primary"
                      aria-label={`Watch replay · ${faceoff(single.startsAt)} · ${single.opponent}`}
                      onClick={() => go("replays", single.id)}
                    >
                      <Play size={18} aria-hidden />
                      Watch replay
                    </Button>
                  </div>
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
                  {matching &&
                    selected?.subject.kind === "team" &&
                    findings.length > 0 && (
                      <div className="hp-line hl-film-review">
                        <strong>{plural(findings.length, "finding")}</strong>
                        <Button
                          variant="quiet"
                          onClick={() => go("team", single.game)}
                        >
                          Team findings
                          <ArrowRight size={16} aria-hidden />
                        </Button>
                      </div>
                    )}
                </>
              ) : (
                <RowList
                  label="Game replays"
                  cells={{ lead: true, last: true }}
                >
                  {games.slice(0, 3).map((g) => (
                    <ListRow
                      key={g.id}
                      lead={
                        <strong className="hl-timestamp">
                          {clock(g.seconds)}
                        </strong>
                      }
                      name={g.opponent}
                      meta={faceoff(g.startsAt)}
                      open={
                        <button
                          type="button"
                          aria-label={`Watch replay · ${faceoff(g.startsAt)} · ${g.opponent}`}
                          onClick={() => go("replays", g.id)}
                        />
                      }
                    />
                  ))}
                </RowList>
              )}
            </section>
          )}
          {archive && <ScrimmageList {...props} extended />}
          {scouting}
        </div>
      )}
      {selected && current ? (
        <div className="hp-stack">
          <section className="hp-stack hp-sessions">
            <div className="hp-line">
              <h2>Reviewed clips</h2>
              {dates.length === 1 && !matching && (
                <strong className="hp-meta">
                  {dayLabel(current.at)} · {current.title}
                </strong>
              )}
            </div>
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
            <RowList
              label={plural(clips.length, "clip")}
              cells={{ lead: true, last: true }}
            >
              {clips.map(({ key, c, game }) => (
                <ListRow
                  key={key + c.id}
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
                          subject: selected.subject,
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
      ) : filters.subject || filters.game ? (
        <Empty
          action={<Button onClick={() => change({})}>Show recordings</Button>}
        >
          Recording unavailable.
        </Empty>
      ) : (
        !archive &&
        !games.length && (
          <Empty
            action={
              staff ? undefined : (
                <Button onClick={() => go("onice")}>OnIce</Button>
              )
            }
          >
            No video available.
          </Empty>
        )
      )}
      {!sourcesVisible && scouting}
    </div>
  );
}
