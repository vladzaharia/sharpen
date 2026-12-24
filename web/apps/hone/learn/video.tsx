import { ArrowRight, Check, Play, X } from "lucide-react";
import { type ReactNode, useState } from "react";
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
} from "../../../../src/team/coaching/practice-reads";
import { forGame } from "../../../../src/team/coaching/reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { previewDrill } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { clubDates, clubDay } from "../club-zone";
import { clock, iceTime } from "../data";

import {
  clipStill,
  FilmRuler,
  momentStills,
  Reel,
  useFilm,
  useStills,
} from "../film";
import { FilmStyles } from "../film/styles";
import { DrillPreview } from "../lesson/preview";
import { PlusMark } from "../mark";
import { Answer } from "../replay/answer";
import { moments as filmed, type Moment } from "../replay/moments";
import { observationTime } from "../review/model";
import style from "./clips.css?url";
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
  const when = clubDates(dates.map((d) => d.at));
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

  const replay =
    selected && current && selected.subject.kind !== "scout"
      ? data.replays?.find((g) => g.game === current.id)
      : undefined;
  // The clips that can be shown on the game's film, in the order of the rows.
  const onFilm = new Map<string, Moment>();
  if (replay)
    for (const { moment } of filmed(data, replay, staff))
      if (moment?.clip) onFilm.set(moment.clip + moment.key, moment);
  const reel = clips.flatMap(({ key, c }) => {
    const moment = onFilm.get(c.id + key);
    return moment ? [{ moment, c, key }] : [];
  });
  const [chosen, choose] = useState<{ id: string; side: "film" | "do" }>();
  const shown = reel.find((r) => r.moment.id === chosen?.id) ?? reel[0];
  const side =
    (shown && chosen?.id === shown.moment.id && chosen.side) || "film";
  const film = useFilm(
    {
      id: replay?.id ?? "",
      start: shown?.moment.start ?? 0,
      end: shown?.moment.end ?? 0,
    },
    shown?.moment.decision,
  );
  const { near, pictures } = useStills(
    Object.fromEntries(reel.map((r) => [r.c.id, clipStill(r.c).picture])),
  );
  const large = useStills(
    shown?.moment.clip
      ? momentStills({ id: shown.moment.clip, stills: shown.moment.stills })
      : {},
  );
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);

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
  const faceoff = clubDates((data.replays ?? []).map((g) => g.startsAt));
  const review = selected.reviews?.find((r) => r.gameId === current.id);
  const opened = replay?.opponent ?? current.title;
  return (
    <div className="hl-video hp-stack">
      <FilmStyles href={style} />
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
      <div className="hone-clips">
        <section className="hone-clips__main" data-paint="plus">
          <header className="hone-clips__head">
            <PlusMark label="Hone+" />
            <h2>
              {opened}, {clubDay(current.at)}
            </h2>
            <span>{plural(clips.length, "clip")}</span>
          </header>
          {shown && (
            <>
              <div className="hone-clips__film" ref={large.near}>
                <Reel
                  film={film}
                  label={`${opened}, ${clubDay(current.at)}`}
                  picture={large.pictures.decision ?? large.pictures.before}
                  bleed
                />
                <div
                  className="hone-clips__stage"
                  data-side={side}
                  ref={setStage}
                  aria-hidden={side === "film" || undefined}
                />
              </div>
              <div className="hone-clips__strip" ref={setStrip} />
              {side === "film" && (
                <FilmRuler film={film} label="Time of the clip" bleed />
              )}
              {reel.length > 1 && (
                <ol className="hone-clips__cuts" ref={near} aria-label="Frames">
                  {reel.map(({ moment, c, key }) => (
                    <li key={moment.id}>
                      <button
                        type="button"
                        aria-pressed={moment.id === shown.moment.id}
                        aria-label={`Show ${observationTime(c.at)} · ${topics[key].name}`}
                        onClick={() => {
                          film.pause();
                          choose({ id: moment.id, side: "film" });
                        }}
                      >
                        {pictures[c.id] && <img src={pictures[c.id]} alt="" />}
                        <span>
                          {moment.matched ? (
                            <Check aria-hidden />
                          ) : (
                            <X aria-hidden />
                          )}
                          {observationTime(c.at)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <div className="hone-clips__say">
                <p>
                  <strong>{topics[shown.key].name}</strong>
                  <span>
                    {reel.indexOf(shown) + 1} of {reel.length}
                  </span>
                </p>
                <Answer
                  key={shown.moment.id}
                  moment={shown.moment}
                  film={film}
                  goalie={shown.moment.goalie}
                  side={side}
                  onSide={(next) => choose({ id: shown.moment.id, side: next })}
                  stage={stage}
                  strip={strip}
                  under
                  self={
                    selected.subject.kind === "personal"
                      ? (data.practice?.self?.number ?? "You")
                      : undefined
                  }
                />
              </div>
            </>
          )}
          {replay && (
            <Button
              variant="primary"
              size="big"
              className="hone-clips__watch"
              aria-label={`Watch replay · ${faceoff(replay.startsAt)} · ${replay.opponent}`}
              onClick={() => go("replays", replay.id)}
            >
              <Play size={18} aria-hidden />
              Watch replay
              <span>
                {faceoff(replay.startsAt)} · {clock(replay.seconds)}
              </span>
            </Button>
          )}
        </section>
        <div className="hone-clips__side">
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
                Reviews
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
          <section>
            <h2>Clips</h2>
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
            <section>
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
    </div>
  );
}
