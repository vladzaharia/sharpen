import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import type { FilmSkip } from "../../../src/team/coaching/admission";
import { filmClock, filmFacts } from "../../../src/team/film-facts";
import { GameFigures, goalieLine, skaterLine } from "../../brand/game-figures";
import { dayLabel, plural } from "../../team/format";
import { Button, SelectField, Sheet } from "../../ui";
import { usePageChange } from "../../use-page-search";
import { HoneLink } from "../hone/entry";
import { FilmEditor } from "./film-editor";
import type { ScreenProps } from "./frame";
import { stepStarts } from "./steps";

type FilmRead = NonNullable<ScreenProps["game"]["film"]>;
const phases = { before: "Before", during: "During", after: "After" };
/** What an automatic order lacked, and the desk's way to make it good. */
const missingFilm: Record<FilmSkip, [fact: string, action: string]> = {
  colors: ["Jersey colors are missing.", "Choose colors"],
  side: ["Home or away is missing.", "Choose side"],
  opponent: ["The opponent is missing.", "Order film"],
  credits: ["Not enough monthly team credits.", "Order film"],
  rink: ["No LiveBarn at this rink.", "Upload video"],
  reviewed: ["Film for this ice time is already ordered.", "Open review"],
  unavailable: ["Film could not be ordered.", "Order film"],
};
export function GameFilm({
  props,
  film,
}: {
  props: ScreenProps;
  film: FilmRead;
}) {
  const { game, time } = props;
  const [edit, setEdit] = useState(false);
  const [limit, setLimit] = useState(3);
  const { phase: selection } = useSearch({ strict: false });
  const selected =
    selection === "before" || selection === "during" || selection === "after"
      ? selection
      : undefined;
  const update = usePageChange();
  const now = time.nowMs / 1000;
  const phase =
    selected ??
    (now < game.startsAt
      ? "before"
      : now < stepStarts(game).after
        ? "during"
        : "after");
  const reviews = film.reviews.filter(
    (r) => game.kind !== "scrimmage" || r.role === "skater",
  );
  const scout = [...film.scout].sort((a, b) => b.startsAt - a.startsAt);
  const editable =
    now >= game.startsAt &&
    (game.status === "scheduled" || game.status === "final");
  if (!editable && !reviews.length && !scout.length && !film.note) return null;
  return (
    <section className="gd-linked-events gd-film">
      <header>
        <h2>Game film</h2>
        {editable && (
          <Button
            variant="quiet"
            aria-haspopup="dialog"
            onClick={() => setEdit(true)}
          >
            Edit reports
          </Button>
        )}
      </header>
      {film.missing && (
        <div className="gd-film-missing">
          <p>{missingFilm[film.missing][0]}</p>
          {(film.missing !== "reviewed" || film.reviewed) && (
            <HoneLink
              staff
              team={game.teamId}
              section="video"
              game={film.reviewed ?? game.id}
            >
              {missingFilm[film.missing][1]}
            </HoneLink>
          )}
        </div>
      )}
      {film.note && <p>{film.note}</p>}
      {scout.length > 0 && (
        <div className="stack">
          <SelectField
            label={`Video notes against ${game.opponent || "this opponent"}`}
            value={String(Math.min(limit, scout.length))}
            options={scout.map((_item, i) => ({
              label:
                i === 0
                  ? "Last game with notes"
                  : `Last ${plural(i + 1, "game")} with notes`,
              value: String(i + 1),
            }))}
            onValueChange={(v) => setLimit(Number(v))}
          />
          {scout.slice(0, limit).map((s) => (
            <p key={s.gameId}>
              <strong>
                {dayLabel(s.startsAt, Date.now() / 1000, game.timeZone)}
              </strong>{" "}
              · {s.note}
            </p>
          ))}
        </div>
      )}
      {reviews.length > 0 && (
        <>
          <fieldset className="gd-film-phase" aria-label="Coaching notes">
            {Object.entries(phases).map(([key, label]) => (
              <Button
                key={key}
                aria-pressed={phase === key}
                variant={phase === key ? "primary" : "quiet"}
                onClick={() => {
                  // A new entry would close "Details", in which this stands on a phone.
                  if (phase !== key) update({ phase: key }, true);
                }}
              >
                {label}
              </Button>
            ))}
          </fieldset>
          {(["skater", "goalie"] as const).map((role) => {
            const rows = reviews.filter((r) => r.role === role);
            return (
              rows.length > 0 && (
                <section key={role}>
                  <h3>{role === "goalie" ? "Goalies" : "Skaters"}</h3>
                  {rows.map((r) => {
                    const { ice, longest, average, zones, overlaps, source } =
                      filmFacts(r);
                    return (
                      <details key={r.personId}>
                        <summary>
                          <strong>
                            #{r.number} {r.name}
                          </strong>{" "}
                          · {r.plan[phase]}
                        </summary>
                        <div className="gd-film-plan">
                          <p className="game-line">
                            {dayLabel(
                              r.startsAt,
                              Date.now() / 1000,
                              game.timeZone,
                            )}{" "}
                            ·{" "}
                            {r.role === "goalie"
                              ? `${ice} in net`
                              : [
                                  `${ice} on ice`,
                                  plural(r.shifts, "shift"),
                                  average && `${average} average`,
                                  average && longest && `${longest} longest`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                          </p>
                          {r.official && (
                            <>
                              <strong>League stats</strong>
                              <GameFigures
                                items={
                                  r.official.goalie
                                    ? goalieLine(
                                        r.official.saves,
                                        null,
                                        r.official.goalsAgainst,
                                      )
                                    : skaterLine(
                                        r.official.goals,
                                        r.official.assists,
                                        r.official.points,
                                        r.official.pim,
                                      )
                                }
                              />
                            </>
                          )}
                          <p>
                            On ice · {r.goalsFor} for · {r.goalsAgainst} against
                          </p>
                          {r.role === "skater" &&
                            r.shiftSeconds &&
                            r.shiftSeconds.length > 1 && (
                              <p>
                                Shift lengths ·{" "}
                                {r.shiftSeconds.map(filmClock).join(" · ")}
                              </p>
                            )}
                          {r.role === "skater" && !!r.estimatedEdges && (
                            <p>
                              {r.estimatedEdges === 1
                                ? "1 estimated start or end"
                                : `${r.estimatedEdges} estimated starts or ends`}
                            </p>
                          )}
                          {zones.length > 0 && (
                            <p>
                              Located time
                              {r.located !== undefined && ` ${r.located}%`} ·{" "}
                              {zones
                                .map(
                                  (z) =>
                                    `${z.percent}% ${z.label.toLowerCase()}`,
                                )
                                .join(" · ")}
                            </p>
                          )}
                          {overlaps.length > 0 && (
                            <p>
                              Shared ice ·{" "}
                              {overlaps
                                .map((p) => `#${p.number} (${p.time})`)
                                .join(" · ")}
                            </p>
                          )}
                          {r.focus && (
                            <p>
                              <strong>Focus</strong> {r.focus}
                            </p>
                          )}
                          <p>
                            <strong>Film report</strong> {r.plan.strength}
                          </p>
                          <p>
                            <strong>Drill</strong> {r.plan.drill}
                          </p>
                          <p>
                            <strong>Track</strong> {r.plan.measure}
                          </p>
                          {source && (
                            <a
                              href={source}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Open report
                            </a>
                          )}
                        </div>
                      </details>
                    );
                  })}
                </section>
              )
            );
          })}
        </>
      )}
      {editable && edit && (
        <Sheet title="This game’s reports" onClose={() => setEdit(false)}>
          <FilmEditor
            props={props}
            initial={reviews.filter((r) => r.gameId === game.id)}
            note={film.note}
            close={() => setEdit(false)}
          />
        </Sheet>
      )}
    </section>
  );
}
