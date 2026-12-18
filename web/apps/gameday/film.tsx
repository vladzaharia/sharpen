import { useState } from "react";
import { GameFigures, goalieLine, skaterLine } from "../../brand/game-figures";
import { dayLabel, plural } from "../../team/format";
import { Button, SelectField, Sheet } from "../../ui";
import { FilmEditor } from "./film-editor";
import type { ScreenProps } from "./frame";
import { stepStarts } from "./steps";

type FilmRead = NonNullable<ScreenProps["game"]["film"]>;
const phases = { before: "Before", during: "During", after: "After" };
const duration = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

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
  const [selected, setPhase] = useState<keyof typeof phases>();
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
              <strong>{dayLabel(s.startsAt, game.timeZone)}</strong> · {s.note}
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
                onClick={() => setPhase(key as keyof typeof phases)}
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
                  {rows.map((r) => (
                    <details key={r.personId}>
                      <summary>
                        <strong>
                          #{r.number} {r.name}
                        </strong>{" "}
                        · {r.plan[phase]}
                      </summary>
                      <div className="gd-film-plan">
                        <p className="game-line">
                          {dayLabel(r.startsAt, game.timeZone)} ·{" "}
                          {duration(r.seconds)} on ice ·{" "}
                          {plural(r.shifts, "shift")} · {duration(r.longest)}{" "}
                          longest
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
                          {r.offensive != null &&
                            ` · ${r.offensive}% offensive`}
                          {r.defensive != null &&
                            ` · ${r.defensive}% defensive`}
                        </p>
                        {r.partners.length > 0 && (
                          <p>
                            Shared ice ·{" "}
                            {r.partners
                              .map(
                                (p) => `#${p.number} (${duration(p.seconds)})`,
                              )
                              .join(" · ")}
                          </p>
                        )}
                        {r.focus && (
                          <p>
                            <strong>Focus</strong> {r.focus}
                          </p>
                        )}
                        <p>
                          <strong>Strength</strong> {r.plan.strength}
                        </p>
                        <p>
                          <strong>Drill</strong> {r.plan.drill}
                        </p>
                        <p>
                          <strong>Track</strong> {r.plan.measure}
                        </p>
                        {r.url && (
                          <a href={r.url} target="_blank" rel="noreferrer">
                            Open report
                          </a>
                        )}
                      </div>
                    </details>
                  ))}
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
