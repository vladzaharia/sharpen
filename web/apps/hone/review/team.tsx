import { Megaphone, Swords, Users } from "lucide-react";
import {
  Action,
  Button,
  Climb,
  ListRow,
  RowList,
  Strip,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { count, staffReads } from "../../../../src/team/coaching/reads";
import {
  scoring,
  teamExamples,
} from "../../../../src/team/coaching/scrimmage-review";
import {
  type Scrimmage,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import { type Metric, topics } from "../../../../src/team/coaching/topics";
import { filmClock } from "../../../../src/team/film-facts";
import { useTop } from "../../../shell/stage";
import { clubDates, clubDay } from "../club-zone";

import { DrillRow } from "../film";
import { learningVisit } from "../learning";
import { CompareObservations, TeamObservations } from "../observations";
import { Board, Seen } from "../prep-board";
import { Nothing } from "../prep-rink";
import { Games } from "../prep-scout";
import { Ticks } from "../prep-ticks";
import { chosen, type Read, result } from "../prep-words";
import { replayClock } from "../replay/clock";
import { TeamLesson } from "../team-lesson";
import { drillFor } from "../training-choice";
import { Control } from "./control";
import { GameCues } from "./focus";
import { directGames, forGame, gameDates, type Surface } from "./model";
import { GameRink } from "./personal";

const NAME = "Team findings";

/** What the team did in its games: one finding at a time on film, or the
 * plays of a scrimmage that has no findings of its own. */
export function Team({
  surface,
  game,
  selected,
}: {
  surface: Surface;
  game?: string;
  selected?: Metric | null;
}) {
  const { data, staff, open, select, visit, busy } = surface;
  const all = data.evidence?.team ?? [];
  const findings = forGame(all, game);
  const gone = selected && !all.some((f) => f.key === selected);
  useTop(gone ? "steel" : "snow");
  if (gone)
    return (
      <Nothing name={NAME} lines={["Finding", "unavailable"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ name: "team", game })}
        >
          All findings
        </Button>
      </Nothing>
    );
  const notes = staff ? (data.notes ?? []) : [];
  const sessions = data.scrimmages?.sessions ?? [];
  const dates = gameDates(all);
  for (const day of [
    ...sessions.map((s) => ({
      id: scrimmageKey(s.date),
      title: "Scrimmage",
      at: s.startsAt,
    })),
    ...notes.map((row) => ({ id: row.game, title: row.title, at: row.at })),
  ])
    if (!dates.some((d) => d.id === day.id)) dates.push(day);
  dates.sort((a, b) => b.at - a.at);
  const day = dates.find((d) => d.id === game);
  const session = game
    ? sessions.find((s) => scrimmageKey(s.date) === game)
    : !findings.length
      ? sessions[0]
      : undefined;
  const direct =
    staff && game
      ? data.evidence?.matchups.find((m) =>
          directGames(m).some((g) => g.id === game),
        )
      : undefined;
  const players =
    staff &&
    (data.reviews?.some((r) => !game || r.gameId === game) ||
      data.evidence?.players.some((p) => forGame(p.findings, game).length > 0));
  const games =
    game && !day ? (
      <Button size="big" onClick={() => select({ name: "team" })}>
        All games
      </Button>
    ) : (
      <Games
        games={dates}
        game={game}
        all="All games"
        change={(id) => select({ name: "team", game: id })}
      />
    );
  const actions = (
    <>
      {players && (
        <Action
          sign={<Users />}
          onClick={() => open({ name: "players", game })}
        >
          Player coaching
        </Action>
      )}
      {staff && !!data.evidence?.scouts.length && (
        <Action sign={<Megaphone />} onClick={() => open({ name: "scouting" })}>
          Scouting
        </Action>
      )}
      {session && !findings.length && visit && (
        <Action
          sign={<Users />}
          onClick={() =>
            visit({ page: "scrimmages", game: session.date, detail: "" })
          }
        >
          Skaters and goals
        </Action>
      )}
    </>
  );
  const items = findings.map(
    (finding): Read => ({ finding, game, subject: { kind: "team" } }),
  );
  const read = chosen(items, selected);
  const own = all.find((f) => f.key === read?.finding.key);
  if (selected && game && !findings.some((f) => f.key === selected))
    return (
      <Nothing name={NAME} lines={["No observations", "in this game"]}>
        <Button
          variant="primary"
          size="big"
          onClick={() => select({ name: "team", key: selected })}
        >
          All games
        </Button>
      </Nothing>
    );
  return (
    <>
      {!read && session ? (
        <TeamLesson
          key={session.date}
          session={session}
          guide={data.learning}
          name={NAME}
          fact={clubDay(session.startsAt)}
          games={games}
          busy={busy}
          learn={surface.learn}
          watch={
            visit && (({ jump, card }) => visit(learningVisit(jump, card.id)))
          }
          replay={
            visit &&
            (() => visit({ page: "scrimmages", game: session.date, at: 0 }))
          }
          actions={actions}
        />
      ) : (
        <Board
          surface={surface}
          paint="snow"
          name={NAME}
          fact={day ? clubDay(day.at) : data.name}
          games={games}
          items={items}
          selected={selected}
          choose={(key) => select({ name: "team", game, key })}
          label="Findings"
          empty={["No team", "observations"]}
          actions={actions}
          seen={
            read &&
            own && (
              <Seen read={read} own={data.name}>
                <ByGame
                  surface={surface}
                  finding={own}
                  game={game}
                  open={(id) => open({ name: "team", game: id, key: own.key })}
                />
              </Seen>
            )
          }
        />
      )}
      {game && session && (
        <section {...paintProps("snow")} className="hone-prep__list">
          <Reviewed session={session} surface={surface} plays={!!read} />
        </section>
      )}
      <section {...paintProps("snow")} className="hone-prep__list">
        <GroupDrill surface={surface} game={game} />
        <Notes rows={notes.filter((n) => !game || n.game === game)} />
        {!game && <Scrimmages sessions={sessions} open={open} />}
      </section>
      <section {...paintProps("snow")} className="hone-prep__list">
        {day && <GameRink data={data} game={day.id} />}
        {game && <GameCues surface={surface} game={game} />}
        <Control times={data.evidence?.times} game={game} />
        {!game && <CompareObservations sessions={sessions} actions={surface} />}
      </section>
      {direct && (
        <Strip
          paint="steel"
          sign={<Swords />}
          name="Head to head"
          fact={direct.name}
          onPress={() => open({ name: "match", id: direct.id, game })}
        />
      )}
    </>
  );
}

function ByGame({
  surface: { data },
  finding,
  game,
  open,
}: {
  surface: Surface;
  finding: Read["finding"];
  game?: string;
  open(game: string): void;
}) {
  const when = clubDates(finding.games.map((g) => g.at));
  return (
    <RowList label="By game">
      {finding.games.map((g) => (
        <ListRow
          key={g.id}
          item={g.id}
          name={`${when(g.at)} · vs ${g.title}`}
          meta={[
            g.seen > 0 ? count(g) : "No observations",
            g.id === data.last?.id &&
              data.last.score &&
              result(data.last.score),
          ]
            .filter(Boolean)
            .join(" · ")}
          fact={g.seen > 0 && <Ticks hits={g.hits} seen={g.seen} />}
          open={
            <button
              type="button"
              aria-current={g.id === game || undefined}
              onClick={() => open(g.id)}
            />
          }
        />
      ))}
    </RowList>
  );
}

/** What was counted in one scrimmage, and what the team did in it. */
function Reviewed({
  session,
  surface,
  plays,
}: {
  session: Scrimmage;
  surface: Surface;
  /** The plays, where no lesson above shows them. */
  plays: boolean;
}) {
  const { data, visit, busy } = surface;
  const reviewed = plays
    ? teamExamples(session, data.learning)
        .items.filter((i) => i.card.scene)
        .sort((a, b) => a.jump.at - b.jump.at)
    : [];
  return (
    <>
      <dl className="hone-prep__does">
        <div>
          <dt>Score</dt>
          <dd>{scoring(session).score}</dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>{filmClock(session.endsAt - session.startsAt)}</dd>
        </div>
        <div>
          <dt>Skaters</dt>
          <dd>{session.skaters.length}</dd>
        </div>
        <div>
          <dt>In their zone</dt>
          <dd>{session.offensive}%</dd>
        </div>
      </dl>
      <TeamObservations session={session} surface={surface} />
      {reviewed.length > 0 && (
        <section className="hone-prep__clips">
          <Climb as="h2">Reviewed plays</Climb>
          <RowList label="Reviewed plays" cells={{ last: true }}>
            {reviewed.map(({ card, jump }) => (
              <ListRow
                key={card.id}
                item={card.id}
                name={`${replayClock(jump.at)} · ${card.title}`}
                meta={card.scene?.read}
                open={
                  visit && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Watch ${replayClock(jump.at)} · ${card.title}`}
                      onClick={() => visit(learningVisit(jump, card.id))}
                    />
                  )
                }
              />
            ))}
          </RowList>
        </section>
      )}
    </>
  );
}

function GroupDrill({ surface, game }: { surface: Surface; game?: string }) {
  const focus = surface.staff && staffReads(surface.data.evidence, game)[0];
  const drill = focus && drillFor(focus.key);
  return (
    drill && (
      <section className="hone-prep__clips">
        <Climb as="h2">
          Group drill <small>{topics[focus.key].name}</small>
        </Climb>
        <DrillRow
          label="Group drill"
          drills={[
            {
              id: focus.key,
              drill: drill.x,
              name: drill.x.title,
              note: `${drill.x.players} · ${drill.x.minutes} min`,
            },
          ]}
          onPick={() => surface.practice(drill.i, drill.detail)}
        />
        <p className="hone-prep__say">
          <strong>Target</strong> · {drill.x.target}
        </p>
      </section>
    )
  );
}

function Notes({ rows }: { rows: NonNullable<Surface["data"]["notes"]> }) {
  return (
    rows.length > 0 && (
      <section className="hone-prep__clips">
        <Climb as="h2">Game notes</Climb>
        <RowList label="Game notes">
          {rows.map((row) => (
            <ListRow
              key={row.game}
              item={row.game}
              name={`${clubDay(row.at)} · ${row.title}`}
              meta={row.note}
            />
          ))}
        </RowList>
      </section>
    )
  );
}

function Scrimmages({
  sessions,
  open,
}: {
  sessions: Scrimmage[];
  open: Surface["open"];
}) {
  return (
    sessions.length > 0 && (
      <section className="hone-prep__clips">
        <Climb as="h2">Scrimmage reviews</Climb>
        <RowList label="Scrimmage reviews" cells={{ lead: true, last: true }}>
          {sessions.map((s) => (
            <ListRow
              key={s.date}
              item={s.date}
              name={`${clubDay(s.startsAt)} · vs ${s.opponent}`}
              lead={<strong>{scoring(s).score}</strong>}
              open={
                <button
                  type="button"
                  onClick={() =>
                    open({ name: "team", game: scrimmageKey(s.date) })
                  }
                />
              }
            />
          ))}
        </RowList>
      </section>
    )
  );
}
