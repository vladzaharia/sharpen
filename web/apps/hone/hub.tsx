import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, ChevronRight, Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, Panel, RowList } from "../../../packages/ui/src";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import {
  count,
  gameDates,
  sampleLabel,
} from "../../../src/team/coaching/reads";
import { topics } from "../../../src/team/coaching/topics";
import { groupLabel } from "../../../src/training/practice";
import { quickSessions } from "../../../src/training/sessions";
import { summaries } from "../../../src/training/summary";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { type HubData, iceTime, type Screen, when } from "./data";
import { DrillStats } from "./lesson";
import { DrillPreview } from "./lesson/preview";
import { HoneMark } from "./mark";
import { canSave, draftOf } from "./practice/session";
import type { FilmExample } from "./review/model";
import { choices, setupCode, suggestedSessions } from "./training-choice";

type Props = {
  data: HubData;
  staff: boolean;
  go: (page: Screen, detail?: string) => void;
  examples: (example: FilmExample) => void;
  send: (change: PracticeChange) => Promise<boolean>;
  busy: boolean;
  picker?: ReactNode;
};
function Shortcut({ go, children }: { go: () => void; children: ReactNode }) {
  return (
    <Button variant="quiet" onClick={go}>
      {children}
      <ArrowUpRight size={16} aria-hidden />
    </Button>
  );
}

type Selection = ReturnType<typeof choices>;

function Feature({
  data,
  go,
  staff,
  selection,
  examples,
  busy,
}: Props & { selection: Selection }) {
  const { lead, coach, paired } = selection;
  if (!lead) return null;
  const { i, x } = lead;
  const plan = data.practice.plan;
  const start =
    plan &&
    plan.drills.length > 0 &&
    plan.drills[0] === i &&
    canSave(draftOf(plan));
  const assigned = paired ? coach : undefined;
  const example = assigned?.example;
  const finding = assigned?.focus;
  const prep = assigned?.page === "prep";
  const next = prep ? data.next : data.last;
  const event =
    assigned &&
    next &&
    [when(next.startsAt), next.title, !staff && next.spot]
      .filter(Boolean)
      .join(" · ");
  return (
    <Panel className="hone-feature">
      <div className="hone-lead">
        <h2>{x.title}</h2>
        <p className="hone-duration">
          <strong>{x.minutes} min</strong> · {x.players}
          {start && (
            <span className="hone-upcoming">
              Drill 1 of {plan.drills.length} · {plan.minutes} min session
            </span>
          )}
        </p>
      </div>
      <DrillPreview className="hone-rink-map" x={x} />
      <div className="hone-focus">
        <DrillStats i={i} x={x} />
        {finding && example && (
          <Button
            className="hone-observed"
            variant="quiet"
            aria-label={`History and examples · ${topics[finding.key].name} · ${count(finding)} · ${sampleLabel(finding)}`}
            onClick={() => examples(example)}
          >
            <span>
              <span>{topics[finding.key].name}</span>
              <strong>{count(finding)}</strong>
              <span className="hone-meta">
                {sampleLabel(finding)}
                {finding.unclear > 0 &&
                  ` · ${finding.unclear} unclear, excluded`}
              </span>
            </span>
            <ChevronRight size={17} aria-hidden />
          </Button>
        )}
        <p>{assigned?.cue ?? x.steps[0]}</p>
        {event ? (
          <p className="hone-meta">{event}</p>
        ) : (
          <p className="hone-meta">{x.target}</p>
        )}
      </div>
      <div className="hone-feature-actions">
        {start ? (
          <Button variant="primary" disabled={busy} onClick={() => go("skate")}>
            <Play size={17} aria-hidden /> Start session
          </Button>
        ) : (
          <Button variant="primary" onClick={() => go(i, setupCode(x))}>
            Open drill
            <ArrowRight size={18} aria-hidden />
          </Button>
        )}
        {assigned && !start ? (
          <Button
            onClick={() => go(assigned.page, prep ? undefined : data.last?.id)}
          >
            {prep
              ? staff
                ? "Opponent brief"
                : "Game prep"
              : staff
                ? "Game review"
                : "My review"}
          </Button>
        ) : (
          <Button onClick={() => go("plan")}>
            {staff ? "Group plan" : "My plan"}
          </Button>
        )}
      </div>
    </Panel>
  );
}

function Drills({
  data,
  go,
  busy,
  send,
  selection,
}: Props & { selection: Selection }) {
  const state = data.practice;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Drills</h2>
        <Button onClick={() => go("basics")}>Basics</Button>
        <Shortcut go={() => go("library")}>
          View all {summaries.length}
        </Shortcut>
      </div>
      {selection.more.length > 0 && (
        <RowList
          className="hone-picks"
          label="Drills"
          cells={{ lead: true, last: true }}
        >
          {selection.more.map(({ i, x }) => {
            const saved = state.favorites.includes(i);
            return (
              <ListRow
                key={i}
                lead={<DrillPreview x={x} />}
                name={x.title}
                open={
                  <button type="button" onClick={() => go(i, setupCode(x))} />
                }
                meta={
                  <>
                    {x.minutes} min · {x.players}
                  </>
                }
                menu={
                  <Button
                    variant="quiet"
                    disabled={busy}
                    aria-pressed={saved}
                    aria-label={`${saved ? "Remove from saved" : "Save"} · ${x.title}`}
                    onClick={() =>
                      void send({ op: "favorite", drill: i, save: !saved })
                    }
                  >
                    {saved ? "Saved" : "Save"}
                  </Button>
                }
              />
            );
          })}
        </RowList>
      )}
    </section>
  );
}

function PracticeLinks({
  data,
  staff,
  go,
  selection,
}: Props & { selection: Selection }) {
  const { practice: p } = data;
  const { paired, lead } = selection;
  const picks = suggestedSessions(data, staff, selection);
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Sessions</h2>
        <Shortcut go={() => go("sessions")}>
          View all {quickSessions.length}
        </Shortcut>
      </div>
      <RowList label="Sessions" cells={{ last: true }}>
        {((paired && !p.plan?.drills.length) || !lead) && (
          <ListRow
            name={staff ? "Group plan" : "My plan"}
            meta={
              p.plan
                ? `${p.plan.minutes} min · ${plural(p.plan.drills.length, "drill")}`
                : "Solo, pairs or trios"
            }
            open={<button type="button" onClick={() => go("plan")} />}
          />
        )}
        {picks.map(({ i, item: { title, setup, drills } }) => (
          <ListRow
            key={i}
            name={title}
            meta={
              <>
                {setup.minutes} min · {groupLabel(setup.people, setup.goalie)} ·{" "}
                {plural(drills.length, "drill")}
              </>
            }
            open={
              <button type="button" onClick={() => go("sessions", String(i))} />
            }
          />
        ))}
        {p.shared.length > 0 && (
          <ListRow
            name="Shared plans"
            meta={plural(p.shared.length, "plan")}
            open={<button type="button" onClick={() => go("shared")} />}
          />
        )}
        <ListRow
          name="Training log"
          meta={
            p.log[0]
              ? `${when(p.log[0].at)} · ${p.log[0].minutes} min`
              : "No sessions yet"
          }
          open={<button type="button" onClick={() => go("log")} />}
        />
      </RowList>
    </section>
  );
}

function FilmLinks({
  data,
  staff,
  go,
  selection,
}: Props & { selection: Selection }) {
  const { evidence, reviews, last, next } = data;
  const search = useSearch({ strict: false });
  const params = scopedSearch(search, data.guildId, { team: data.team });
  const { coach, paired } = selection;
  const games = gameDates(
    (staff ? evidence?.team : evidence?.personal) ?? [],
    staff ? [] : reviews,
  );
  const game = games[0];
  const review = !staff && reviews?.find((r) => r.gameId === game?.id);
  const shown =
    paired && !data.practice.plan?.drills.length ? coach?.page : undefined;
  const prep = coach?.page === "prep" && shown !== "prep";
  const repeated = !staff && shown === "review" && game?.id === last?.id;
  const targets = evidence?.scouts ?? [];
  const playerCount = new Set([
    ...(reviews ?? []).map((r) => r.personId),
    ...(evidence?.players ?? []).map((p) => p.id),
  ]).size;
  if (!data.plus && !last && !next) return null;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>
          {data.plus && <HoneMark plus />}
          {data.plus ? (staff ? "Team review" : "Personal coaching") : "Games"}
        </h2>
        {staff ? (
          <Link
            className="button button--quiet"
            to="/apps/gameday/team/$view"
            params={{ view: "calendar" }}
            search={params}
          >
            Calendar
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        ) : (
          <Link
            className="button button--quiet"
            to={playerPaths.schedule}
            search={params}
          >
            Calendar
            <ArrowUpRight size={16} aria-hidden />
          </Link>
        )}
      </div>
      <RowList label="Games" cells={{ last: true }}>
        {prep && (
          <ListRow
            name={staff ? "Opponent brief" : "Game prep"}
            meta={coach.cue}
            open={<button type="button" onClick={() => go("prep")} />}
          />
        )}
        {data.plus && game && !repeated && (
          <ListRow
            name={staff ? "Team findings" : "My review"}
            meta={`${when(game.at)} · ${game.title}${review ? ` · ${iceTime(review)}` : ""}`}
            open={
              <button
                type="button"
                onClick={() => (staff ? go("team") : go("review", game.id))}
              />
            }
          />
        )}
        {data.plus && staff && playerCount > 0 && (
          <ListRow
            name="Player coaching"
            meta={plural(playerCount, "player")}
            open={<button type="button" onClick={() => go("players")} />}
          />
        )}
        {data.plus && staff && (
          <ListRow
            name="Scouting"
            meta={
              targets.length
                ? plural(targets.length, "opponent")
                : "No reports yet"
            }
            open={
              <button
                type="button"
                onClick={() => go(targets.length ? "scouting" : "video")}
              />
            }
          />
        )}
        {data.plus && staff && !!evidence?.matchups.length && (
          <ListRow
            name="Head to head"
            meta={plural(evidence.matchups.length, "matchup")}
            open={<button type="button" onClick={() => go("matchups")} />}
          />
        )}
        {data.plus && staff && (
          <ListRow
            name="Game film"
            open={<button type="button" onClick={() => go("video")} />}
          />
        )}
        {[last, next].map((g) =>
          g ? (
            <ListRow
              key={g.id}
              name={g === last ? "Game report" : (g.spot ?? "Game details")}
              meta={`${when(g.startsAt)} · ${g.title}`}
              open={
                staff ? (
                  <Link
                    to="/apps/gameday/$gameId"
                    params={{ gameId: g.id }}
                    search={params}
                  />
                ) : (
                  <Link
                    to={playerPaths.game}
                    params={{ gameId: g.id }}
                    search={params}
                  />
                )
              }
            />
          ) : null,
        )}
      </RowList>
      {data.plus && !staff && !game && !review && !last && !next && (
        <p className="hone-meta">No reviews yet.</p>
      )}
    </section>
  );
}

export function Hub(props: Props) {
  const { data, staff, picker } = props;
  const selection = choices(data, staff);
  const draft = staff ? data.draft : null;
  return (
    <div className="app-content hone-hub">
      <header className="hone-heading">
        <h1>
          {data.plus ? (staff ? "Team coaching" : "My coaching") : "Training"}
        </h1>
        {picker}
      </header>
      <Feature {...props} selection={selection} />
      <div className="hone-grid" data-coaching={data.plus}>
        <Drills {...props} selection={selection} />
        {!data.plus && <PracticeLinks {...props} selection={selection} />}
        <div className="hone-column">
          <FilmLinks {...props} selection={selection} />
          {draft && (
            <section className="hone-stack">
              <h2>Draft check</h2>
              <p className="hone-meta">
                {plural(draft.skaters, "skater")} ·{" "}
                {plural(draft.goalies, "goalie")} · {draft.locked} locked
              </p>
              {[...draft.highlights, ...draft.tradeoffs].map((line) => (
                <p key={line}>{line}</p>
              ))}
            </section>
          )}
        </div>
        {data.plus && <PracticeLinks {...props} selection={selection} />}
      </div>
    </div>
  );
}
