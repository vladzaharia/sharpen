import { Link, useSearch } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, Panel, RowList } from "../../../packages/ui/src";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import { briefing, forGame } from "../../../src/team/coaching/reads";
import { topics } from "../../../src/team/coaching/topics";
import { summaries } from "../../../src/training/summary";
import { playerPaths } from "../../routes";
import { plural } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { clock, type HubData, type Screen, when } from "./data";
import { DrillStats } from "./lesson";
import { HoneMark } from "./mark";
import { preview } from "./practice/session";

type Props = {
  data: HubData;
  staff: boolean;
  go: (page: Screen) => void;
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

function Actions({ data, staff, go }: Props) {
  const { next, last, draft, plus, practice, evidence, reviews } = data;
  const prep = briefing(data, staff);
  const recent = last
    ? forGame((staff ? evidence?.team : evidence?.personal) ?? [], last.id)[0]
    : undefined;
  const film = last ? reviews?.find((r) => r.gameId === last.id) : undefined;
  const cue = next
    ? (prep?.cue ?? (staff ? draft?.highlights[0] : undefined))
    : recent
      ? topics[recent.key].action
      : staff
        ? undefined
        : film?.plan.after;
  const plan = practice.plan;
  const featured = next ?? last;
  const search = useSearch({ strict: false });
  const link = scopedSearch(search, data.guildId, { team: data.team });
  const openReview = plus && (next ? !!prep?.cue : !!(recent || film));
  const detail = featured
    ? [
        when(featured.startsAt),
        !staff && featured.spot,
        staff && next && draft && plural(draft.open, "open spot"),
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>{featured?.title ?? (staff ? "Group ice" : "My ice time")}</h2>
        {featured && (
          <Shortcut go={() => go("plan")}>
            {staff ? "Group ice" : "My plan"}
          </Shortcut>
        )}
      </div>
      <Panel>
        {detail ? (
          <p className="hone-meta">{detail}</p>
        ) : (
          <p className="hone-meta">
            {plan
              ? `${plan.minutes} min · ${plural(plan.people, "player")}`
              : "Solo, pairs or trios"}
          </p>
        )}
        {featured && cue ? (
          <p className="hone-tip">{cue}</p>
        ) : plan?.drills.length ? (
          <p>{plan.drills.map((i) => summaries[i]?.title).join(" · ")}</p>
        ) : null}
        {featured && openReview ? (
          <Button
            variant="primary"
            onClick={() => go(next ? "prep" : "review")}
          >
            {next
              ? staff
                ? "Opponent brief"
                : "Game prep"
              : staff
                ? "Game review"
                : "My review"}
            <ArrowRight size={18} aria-hidden />
          </Button>
        ) : !featured ? (
          <Button variant="primary" onClick={() => go("plan")}>
            {plan ? "View plan" : "Build session"}
            <ArrowRight size={18} aria-hidden />
          </Button>
        ) : staff ? (
          <Link
            className="button button--primary"
            to="/apps/gameday/$gameId"
            params={{ gameId: featured.id }}
            search={link}
          >
            {next ? "Game day" : "Game report"}
            <ArrowRight size={18} aria-hidden />
          </Link>
        ) : (
          <Link
            className="button button--primary"
            to={playerPaths.game}
            params={{ gameId: featured.id }}
            search={link}
          >
            {next ? "Game details" : "Game report"}
            <ArrowRight size={18} aria-hidden />
          </Link>
        )}
      </Panel>
      {staff && draft && (
        <div className="hone-draft">
          <h3>Draft check</h3>
          <p className="hone-meta">
            {plural(draft.skaters, "skater")} ·{" "}
            {plural(draft.goalies, "goalie")} · {draft.locked} locked
          </p>
          {[...draft.highlights, ...draft.tradeoffs].map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </section>
  );
}

function Drills({ data, staff, go, busy, send }: Props) {
  const state = data.practice;
  const picks = [
    ...new Set([
      ...state.priorities,
      ...state.favorites,
      ...(staff ? [24, 1, 5] : [16, 8, 14]),
    ]),
  ].slice(0, 3);
  return (
    <section className="hone-stack">
      <div className="hone-heading">
        <h2>Drills</h2>
        <Shortcut go={() => go("library")}>
          View all {summaries.length}
        </Shortcut>
      </div>
      <RowList label="Drills" cells={{ last: true }}>
        <ListRow
          name="Basics"
          open={<button type="button" onClick={() => go("basics")} />}
        />
        {picks.map((i) => {
          const x = preview(i, state.plan ?? undefined);
          if (!x) return null;
          const saved = state.favorites.includes(i);
          return (
            <ListRow
              key={i}
              name={x.title}
              open={<button type="button" onClick={() => go(i)} />}
              meta={
                <>
                  {x.minutes} min · {x.skill}
                  <DrillStats i={i} x={x} />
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
    </section>
  );
}

function PracticeLinks({ data, staff, go }: Props) {
  const { practice: p } = data;
  return (
    <section className="hone-stack">
      <h2>Practice</h2>
      <RowList label="Practice" cells={{ last: true }}>
        <ListRow
          name={staff ? "Group plan" : "My plan"}
          meta={
            p.plan
              ? `${p.plan.minutes} min · ${plural(p.plan.drills.length, "drill")}`
              : "Solo, pairs or trios"
          }
          open={<button type="button" onClick={() => go("plan")} />}
        />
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

function FilmLinks({ data, staff, go }: Props) {
  const { evidence, reviews, last, next } = data;
  const search = useSearch({ strict: false });
  const params = scopedSearch(search, data.guildId, { team: data.team });
  const review = reviews?.[0];
  const game = (staff ? evidence?.team : evidence?.personal)?.[0]?.games[0];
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
        {data.plus && (game || review) && (
          <ListRow
            name={staff ? "Team findings" : "My review"}
            meta={
              review
                ? `${when(review.startsAt)} · ${review.title}${staff ? "" : ` · ${clock(review.seconds)} on ice`}`
                : game
                  ? `${when(game.at)} · ${game.title}`
                  : undefined
            }
            open={
              <button
                type="button"
                onClick={() => go(staff ? "team" : "review")}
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
  return (
    <div className="app-content hone-hub">
      <header className="hone-heading">
        <h1>
          {data.plus ? (staff ? "Team coaching" : "My coaching") : "Training"}
        </h1>
        {picker}
      </header>
      <div className="hone-grid">
        <div className="hone-column">
          <Actions {...props} />
          {data.plus && <FilmLinks {...props} />}
        </div>
        <div className="hone-column">
          <Drills {...props} />
          <PracticeLinks {...props} />
          {!data.plus && <FilmLinks {...props} />}
        </div>
      </div>
    </div>
  );
}
