import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, ChevronRight, Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, Panel, RowList } from "../../../packages/ui/src";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import { count, gameDates } from "../../../src/team/coaching/reads";
import { topics } from "../../../src/team/coaching/topics";
import { groupLabel } from "../../../src/training/practice";
import { quickSessions } from "../../../src/training/sessions";
import { summaries } from "../../../src/training/summary";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { sampleScope } from "./card";
import { clock, type HubData, iceTime, type Screen, when } from "./data";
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
  const scope = finding && sampleScope(finding);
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
        {event && <p className="hone-meta">{event}</p>}
        <p>{assigned?.cue ?? x.steps[0]}</p>
        {!event && <p className="hone-meta">{x.target}</p>}
        {finding && example && (
          <Button
            className="hone-observed"
            variant="quiet"
            aria-label={`History and examples · ${topics[finding.key].name} · ${count(finding)} · ${scope}`}
            onClick={() => examples(example)}
          >
            <span>
              <span>{topics[finding.key].name}</span>
              <span className="hone-meta">{scope}</span>
            </span>
            <strong>{count(finding)}</strong>
            <ChevronRight size={17} aria-hidden />
          </Button>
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
  const { evidence, reviews, last } = data;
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
  const opponent = targets.length === 1 ? targets[0] : undefined;
  const matchup =
    evidence?.matchups.length === 1 ? evidence.matchups[0] : undefined;
  const playerCount = new Set([
    ...(reviews ?? []).map((r) => r.personId),
    ...(evidence?.players ?? []).map((p) => p.id),
  ]).size;
  const sessions = data.scrimmages?.sessions;
  // With only class footage, let players go straight to a recent date.
  if (
    !data.replays?.length &&
    !staff &&
    !game &&
    !prep &&
    !data.last &&
    !data.next &&
    sessions?.length
  )
    return (
      <section className="hone-stack">
        <div className="hone-heading">
          <h2>
            <HoneMark plus />
            Scrimmages
          </h2>
          <Shortcut go={() => go("scrimmages")}>
            View all {sessions.length}
          </Shortcut>
        </div>
        <RowList label="Recent scrimmages" cells={{ last: true }}>
          {sessions.slice(0, 2).map((s) => (
            <ListRow
              key={s.date}
              name={`${when(s.startsAt)} · vs ${s.opponent}`}
              meta={`${clock(s.endsAt - s.startsAt)} of play · ${plural(s.skaters.length, "skater")}`}
              open={
                <button
                  type="button"
                  onClick={() => go("scrimmages", s.date)}
                />
              }
            />
          ))}
        </RowList>
      </section>
    );
  const links = (
    <>
      {prep && (
        <ListRow
          name={staff ? "Opponent brief" : "Game prep"}
          meta={coach.cue}
          open={<button type="button" onClick={() => go("prep")} />}
        />
      )}
      {game && !repeated && (
        <ListRow
          name={staff ? "Team findings" : "My review"}
          meta={[
            when(game.at),
            game.title,
            review && iceTime(review).replaceAll(" ", "\u00a0"),
            review &&
              review.role === "skater" &&
              plural(review.shifts, "shift").replace(" ", "\u00a0"),
          ]
            .filter(Boolean)
            .join("\u00a0· ")}
          open={
            <button
              type="button"
              onClick={() => (staff ? go("team") : go("review", game.id))}
            />
          }
        />
      )}
      {data.replays?.[0] && (
        <ListRow
          name="Game replays"
          meta={`${plural(data.replays.length, "game")} · Latest ${when(data.replays[0].startsAt)}`}
          open={<button type="button" onClick={() => go("replays")} />}
        />
      )}
      {sessions?.[0] && (
        <ListRow
          name="Scrimmages"
          meta={`${plural(sessions.length, "session")} · Latest ${when(sessions[0].startsAt)} vs ${sessions[0].opponent}`}
          open={<button type="button" onClick={() => go("scrimmages")} />}
        />
      )}
      {staff && playerCount > 0 && (
        <ListRow
          name="Player coaching"
          meta={plural(playerCount, "player")}
          open={<button type="button" onClick={() => go("players")} />}
        />
      )}
      {staff && (
        <ListRow
          name="Scouting"
          meta={
            opponent
              ? `${opponent.name} · ${plural(opponent.played, "game")}`
              : targets.length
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
      {staff && !!evidence?.matchups.length && (
        <ListRow
          name="Head to head"
          meta={matchup?.name ?? plural(evidence.matchups.length, "matchup")}
          open={<button type="button" onClick={() => go("matchups")} />}
        />
      )}
    </>
  );
  if (!staff)
    return (
      <Games
        data={data}
        staff={false}
        coaching={links}
        empty={!game && !sessions?.length && !data.replays?.length}
      />
    );
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>
          <HoneMark plus />
          Team review
        </h2>
        <Button onClick={() => go("video")}>Game film</Button>
      </div>
      <RowList label="Team review" cells={{ last: true }}>
        {links}
      </RowList>
    </section>
  );
}

function Games({
  data,
  staff,
  coaching,
  empty,
}: Pick<Props, "data" | "staff"> & { coaching?: ReactNode; empty?: boolean }) {
  const { next, last } = data;
  const params = scopedSearch(useSearch({ strict: false }), data.guildId, {
    team: data.team,
  });
  if (!coaching && !next && !last) return null;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>
          {coaching ? (
            <>
              <HoneMark plus />
              Personal coaching
            </>
          ) : (
            "Games"
          )}
        </h2>
        {staff ? (
          <Link
            className="button button--quiet"
            to="/apps/gameday/team/$view"
            params={{ view: "calendar" }}
            search={params}
          >
            Calendar <ArrowUpRight size={16} aria-hidden />
          </Link>
        ) : (
          <Link
            className="button button--quiet"
            to={playerPaths.schedule}
            search={params}
          >
            Calendar <ArrowUpRight size={16} aria-hidden />
          </Link>
        )}
      </div>
      {empty && !last && !next ? (
        <p className="hone-meta">No reviews yet.</p>
      ) : (
        <RowList label="Games" cells={{ last: true }}>
          {coaching}
          {[next, last].map((g) =>
            g ? (
              <ListRow
                key={g.id}
                name={
                  g === last
                    ? "Game report"
                    : (!staff && g.spot) || "Game details"
                }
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
      <div className="hone-grid">
        {data.plus && <FilmLinks {...props} selection={selection} />}
        <Drills {...props} selection={selection} />
        <PracticeLinks {...props} selection={selection} />
        {(!data.plus || staff) && (data.next || data.last || draft) && (
          <div className="hone-column">
            <Games data={data} staff={staff} />
            {draft && (
              <section className="hone-stack">
                <h2>Draft check</h2>
                <p className="hone-meta">
                  {plural(draft.skaters, "skater")} ·{" "}
                  {plural(draft.goalies, "goalie")} · {draft.locked} locked ·{" "}
                  {draft.open} open
                </p>
                {[...draft.highlights, ...draft.tradeoffs].map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
