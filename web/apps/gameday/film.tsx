import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import {
  Fault,
  Group,
  ListRow,
  Plate,
  RowList,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import type { FilmSkip } from "../../../src/team/coaching/admission";
import { rinkFilmMinutes } from "../../../src/team/coaching/budget-pricing";
import { keyOf } from "../../../src/team/coaching/report-key";
import type { HoneData } from "../../../src/team/coaching/view";
import { filmClock, filmFacts } from "../../../src/team/film-facts";
import { GameFigures, goalieLine, skaterLine } from "../../brand/game-figures";
import { PersonField } from "../../shell/pick-person";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { dayLabel, plural } from "../../team/format";
import { Button, SelectField } from "../../ui";
import { usePageChange } from "../../use-page-search";
import { HoneLink } from "../hone/entry";
import plus from "../hone/film/plus.css?url";
import { PlusMark } from "../hone/mark";
import mark from "../hone/mark.css?url";
import { FilmEditor } from "./film-editor";
import type { ScreenProps } from "./frame";
import { stepStarts } from "./steps";

type FilmRead = NonNullable<ScreenProps["game"]["film"]>;
type Review = FilmRead["reviews"][number];
type Phase = keyof typeof PHASES;
const PHASES = { before: "Before", during: "During", after: "After" };
const PHASE_OPTIONS = (Object.keys(PHASES) as Phase[]).map((value) => ({
  value,
  label: PHASES[value],
}));
/** What an automatic order lacked, and the desk's way to make it good. */
const missingFilm: Record<FilmSkip, [fact: string, action: string]> = {
  colors: ["Jersey colors are missing.", "Choose colors"],
  side: ["Home or away is missing.", "Choose side"],
  opponent: ["The opponent is missing.", "Order film"],
  credits: ["Not enough monthly team credits.", "Order film"],
  rink: ["No LiveBarn at this rink.", "Upload video"],
  reviewed: ["Film for this ice time is already ordered.", "Open review"],
  long: ["The game is too long for an automatic review.", "Upload video"],
  unavailable: ["Film could not be ordered.", "Order film"],
};
/** One player's notes: the cue of the phase, then what stands behind it. */
function PlayerNotes({
  reviews,
  review,
  phase,
  timeZone,
  choose,
  setPhase,
  onClose,
}: {
  reviews: Review[];
  review: Review;
  phase: Phase;
  timeZone: string;
  choose: (personId: string) => void;
  setPhase: (phase: Phase) => void;
  onClose: () => void;
}) {
  const r = review;
  const { ice, longest, average, zones, overlaps, source } = filmFacts(r);
  return (
    <Task
      title="Player notes"
      paint="plus"
      sign={<PlusMark size="18px" />}
      onClose={onClose}
      footer={
        source && (
          <>
            <a
              className={buttonClass({ variant: "primary" })}
              href={source}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open report
            </a>
          </>
        )
      }
    >
      <div className="gd-film-notes">
        <PersonField
          label="Player"
          empty="Choose a player"
          value={r.personId}
          onChange={choose}
          people={reviews.map((one) => ({
            id: one.personId,
            name: one.name,
            number: one.number,
          }))}
        />
        <Slab
          buttons
          label="Coaching notes"
          options={PHASE_OPTIONS}
          value={phase}
          onChange={setPhase}
        />
        <div className="gd-film-cue">
          <Plate number={String(r.number)} size={44} />
          <div>
            <h3>{r.plan[phase]}</h3>
            <p>
              {dayLabel(r.startsAt, Date.now() / 1000, timeZone)} ·{" "}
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
          </div>
        </div>
        <dl className="gd-film-facts">
          {r.official && (
            <div>
              <dt>League stats</dt>
              <dd>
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
              </dd>
            </div>
          )}
          <div>
            <dt>On ice</dt>
            <dd>
              {r.goalsFor} for · {r.goalsAgainst} against
            </dd>
          </div>
          {r.role === "skater" &&
            r.shiftSeconds &&
            r.shiftSeconds.length > 1 && (
              <div>
                <dt>Shift lengths</dt>
                <dd>{r.shiftSeconds.map(filmClock).join(" · ")}</dd>
              </div>
            )}
          {r.role === "skater" && !!r.estimatedEdges && (
            <div>
              <dt>Times</dt>
              <dd>
                {r.estimatedEdges === 1
                  ? "1 estimated start or end"
                  : `${r.estimatedEdges} estimated starts or ends`}
              </dd>
            </div>
          )}
          {zones.length > 0 && (
            <div>
              <dt>Located time{r.located !== undefined && ` ${r.located}%`}</dt>
              <dd>
                {zones
                  .map((z) => `${z.percent}% ${z.label.toLowerCase()}`)
                  .join(" · ")}
              </dd>
            </div>
          )}
          {overlaps.length > 0 && (
            <div>
              <dt>Shared ice</dt>
              <dd>
                {overlaps.map((p) => `#${p.number} (${p.time})`).join(" · ")}
              </dd>
            </div>
          )}
          {(
            [
              ["Focus", r.focus],
              ["Film report", r.plan.strength],
              ["Drill", r.plan.drill],
              ["Track", r.plan.measure],
            ] as const
          ).map(
            ([name, words]) =>
              words && (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{words}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
    </Task>
  );
}

export function GameFilm({
  props,
  film,
  hone,
}: {
  props: ScreenProps;
  film: FilmRead;
  hone?: HoneData | null;
}) {
  const { game, time } = props;
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(0);
  const [limit, setLimit] = useState(3);
  const [notes, setNotes] = useState(false);
  const [player, setPlayer] = useState<string>();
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
  // A new entry would close "Details", in which this stands on a phone.
  const setPhase = (next: Phase) => {
    if (next !== phase) update({ phase: next }, true);
  };
  const reviews = film.reviews.filter(
    (r) => game.kind !== "scrimmage" || r.role === "skater",
  );
  const scout = [...film.scout].sort((a, b) => b.startsAt - a.startsAt);
  const editable =
    now >= game.startsAt &&
    (game.status === "scheduled" || game.status === "final");
  // How the opponent of the next game plays, read from a game of theirs.
  const them =
    hone?.next?.id === game.id
      ? hone.evidence?.skating?.find((s) => s.id === hone.next?.opponent)
      : undefined;
  const read = them?.state === "figures" ? them : undefined;
  if (!editable && !reviews.length && !scout.length && !film.note && !read)
    return null;
  const shown = reviews.find((r) => r.personId === player);
  return (
    <Group
      name="Game film"
      className="gd-film"
      action={
        editable && (
          <Button
            variant="quiet"
            aria-haspopup="dialog"
            onClick={() => setEdit(true)}
          >
            Edit reports
          </Button>
        )
      }
    >
      <Styles href={mark} />
      <Styles href={plus} />
      {film.missing && (
        <ul className="gd-film-missing">
          <Fault
            name={missingFilm[film.missing][0]}
            action={
              (film.missing !== "reviewed" || film.reviewed) && (
                <HoneLink
                  staff
                  team={game.teamId}
                  section="video"
                  game={film.reviewed ?? game.id}
                >
                  {film.missing === "long" &&
                  game.endsAt - game.startsAt <= rinkFilmMinutes * 60
                    ? "Order film"
                    : missingFilm[film.missing][1]}
                </HoneLink>
              )
            }
          />
        </ul>
      )}
      {film.note && <p className="gd-film-note">{film.note}</p>}
      {(read || scout.length > 0) && (
        <RowList
          label={read ? "From film" : "Video notes"}
          cells={{ last: true }}
        >
          {read && (
            <ListRow
              name={`${read.name} vs ${read.game.vs}`}
              meta={dayLabel(read.game.at, Date.now() / 1000, game.timeZone)}
              open={
                <HoneLink
                  staff
                  team={game.teamId}
                  section="scouting"
                  detail={`${keyOf(read.id)}.habits`}
                  className=""
                >
                  {null}
                </HoneLink>
              }
            />
          )}
          {scout.length > 0 && (
            <ListRow
              name="Video notes"
              meta={plural(scout.length, "game")}
              open={
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setNotes(true)}
                />
              }
            />
          )}
        </RowList>
      )}
      {reviews.length > 0 && (
        <>
          <Slab
            buttons
            label="Coaching notes"
            options={PHASE_OPTIONS}
            value={phase}
            onChange={setPhase}
          />
          {(["skater", "goalie"] as const).map((role) => {
            const rows = reviews.filter((r) => r.role === role);
            const name = role === "goalie" ? "Goalies" : "Skaters";
            return (
              rows.length > 0 && (
                <Group key={role} name={name} heading="h3">
                  <RowList label={name} cells={{ lead: true, last: true }}>
                    {rows.map((r) => (
                      <ListRow
                        key={r.personId}
                        lead={<Plate number={String(r.number)} size={36} />}
                        name={r.name}
                        meta={r.plan[phase]}
                        open={
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={() => setPlayer(r.personId)}
                          />
                        }
                      />
                    ))}
                  </RowList>
                </Group>
              )
            );
          })}
        </>
      )}
      {shown && (
        <PlayerNotes
          reviews={reviews}
          review={shown}
          phase={phase}
          timeZone={game.timeZone}
          choose={setPlayer}
          setPhase={setPhase}
          onClose={() => setPlayer(undefined)}
        />
      )}
      {notes && scout.length > 0 && (
        <Task
          title="Video notes"
          paint="plus"
          sign={<PlusMark size="18px" />}
          onClose={() => setNotes(false)}
          footer={
            <>
              <HoneLink
                staff
                team={game.teamId}
                section="prep"
                game={game.id}
                className={buttonClass({ variant: "primary" })}
              >
                Game prep
              </HoneLink>
            </>
          }
        >
          <div className="gd-film-notes">
            <SelectField
              label="From"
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
            <RowList label="Video notes">
              {scout.slice(0, limit).map((s) => (
                <ListRow
                  key={s.gameId}
                  name={s.note}
                  meta={dayLabel(s.startsAt, Date.now() / 1000, game.timeZone)}
                />
              ))}
            </RowList>
          </div>
        </Task>
      )}
      {editable && edit && (
        <FilmEditor
          key={draft}
          props={props}
          initial={reviews.filter((r) => r.gameId === game.id)}
          note={film.note}
          refresh={() => setDraft((n) => n + 1)}
          close={() => setEdit(false)}
        />
      )}
    </Group>
  );
}
