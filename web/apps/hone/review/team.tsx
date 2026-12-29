import {
  ArrowRight,
  Binoculars,
  CalendarDays,
  ChartColumn,
  CirclePlay,
  Clapperboard,
  Film,
  Gauge,
  GitCompare,
  Layers,
  ListChecks,
  NotebookPen,
  Swords,
  Target,
  Timer,
  Trophy,
  Upload,
  Users,
  Waypoints,
} from "lucide-react";
import { Button, ListRow, RowList } from "../../../../packages/ui/src";
import { ALL_DATES, MANAGE_FILM } from "../../../../src/copy";
import { teamPattern } from "../../../../src/team/coaching/position-review";
import { count, roleOf, staffReads } from "../../../../src/team/coaching/reads";
import { reviewRange } from "../../../../src/team/coaching/review-summary";
import {
  scoring,
  teamExamples,
} from "../../../../src/team/coaching/scrimmage-review";
import {
  type Scrimmage,
  scrimmageKey,
} from "../../../../src/team/coaching/scrimmage-types";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import { filmClock } from "../../../../src/team/film-facts";
import type { StrengthRow } from "../../../../src/team/strength/shown";
import { relatedSkill } from "../../../../src/training/skills";
import { GameFigures } from "../../../brand/game-figures";
import { plural } from "../../../team/format";
import { clubDates, clubDay } from "../club-zone";
import { gameFocus, learningVisit, opportunityFor } from "../learning";
import { DrillPreview } from "../lesson/preview";
import {
  CompareObservations,
  TeamObservations,
  teamMoments,
} from "../observations";
import { Ticks } from "../prep-ticks";
import { result } from "../prep-words";
import { replayClock } from "../replay/clock";
import { Strength } from "../strength";
import { coachingSetup, drillFor } from "../training-choice";
import { TEAM } from "./band";
import { Control } from "./control";
import { GameCues } from "./focus";
import { type Act, type Also, ReviewFrame } from "./frame";
import {
  clubs,
  directGames,
  forGame,
  gameDates,
  gameDays,
  type Subject,
  type Surface,
} from "./model";
import { GameRink } from "./personal";
import { Others, Play, usePlays } from "./plays";

const subject: Subject = { kind: "team" };
/** The drill "Manage the gap". */
const CLOSE_GAP = 25;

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
  const { data, staff, open, select, visit, practice, busy, reports } = surface;
  const all = reports?.goalies ? reports.readings : (data.evidence?.team ?? []);
  const lost = !!selected && !all.some((f) => f.key === selected);
  const here = forGame(all, game);
  const absent =
    !lost && !!selected && !!game && !here.some((f) => f.key === selected);
  const findings = lost || absent ? [] : here;
  const sessions = data.scrimmages?.sessions ?? [];
  const notes = (staff ? (data.notes ?? []) : []).filter(
    (n) => !game || n.game === game,
  );
  const dates = gameDates(all);
  for (const day of [
    ...sessions.map((s) => ({
      id: scrimmageKey(s.date),
      title: "Scrimmage",
      at: s.startsAt,
    })),
    ...(staff ? (data.notes ?? []) : []).map((row) => ({
      id: row.game,
      title: row.title,
      at: row.at,
    })),
  ])
    if (!dates.some((d) => d.id === day.id)) dates.push(day);
  dates.sort((a, b) => b.at - a.at);
  const day = dates.find((d) => d.id === game);
  const session = game
    ? sessions.find((s) => scrimmageKey(s.date) === game)
    : !here.length
      ? sessions[0]
      : undefined;
  const plays = usePlays(session, data.learning);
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
  const focus = findings.find((f) => f.key === selected) ?? findings[0];
  const skill =
    focus && relatedSkill(topics[focus.key].drill, roleOf(focus) === "goalie");
  const lesson = !here.length && !lost && !absent ? session : undefined;
  const group = staff ? staffReads(data.evidence, game)[0] : undefined;
  const shared =
    !!group &&
    !!focus &&
    drillFor(group.key)?.x.title === drillFor(focus.key)?.x.title;
  const reviewed =
    game && session && focus
      ? teamExamples(session, data.learning)
          .items.filter((i) => i.card.scene)
          .sort((a, b) => a.jump.at - b.jump.at)
      : [];
  const cues = game && surface.learn ? gameFocus(data, staff, game).length : 0;
  const times = data.evidence?.times?.some((t) => t.id === game);
  const rink =
    day &&
    [data.next, data.last].some((g) => g && g.id === day.id && g.rink) &&
    day.id;
  const replay =
    session && visit
      ? () => visit({ page: "scrimmages", game: session.date, at: 0 })
      : undefined;
  const everything: Act = {
    label: lost ? "All findings" : ALL_DATES,
    go: () =>
      select(
        lost
          ? { name: "team", game }
          : { name: "team", key: absent ? selected : undefined },
      ),
  };
  const rows: (Also | null | undefined | false | 0 | "")[] = [
    focus && {
      name: "Examples",
      sign: Film,
      fact: count(focus),
      go: () => open({ name: "film", subject, key: focus.key, game }),
    },
    lesson &&
      plays.item &&
      replay && { name: "Watch replay", sign: CirclePlay, go: replay },
    lesson &&
      visit && {
        name: "Skaters and goals",
        sign: Users,
        go: () => visit({ page: "scrimmages", game: lesson.date, detail: "" }),
      },
    focus && {
      name: "By game",
      sign: CalendarDays,
      fact: plural(focus.games.length, "game"),
      body: (
        <ByGame
          surface={surface}
          finding={all.find((f) => f.key === focus.key) ?? focus}
          game={game}
          open={(id) => open({ name: "team", game: id, key: focus.key })}
        />
      ),
    },
    ((game && session) || times || rink) && {
      name: "Numbers",
      sign: ChartColumn,
      body: (
        <>
          {rink && <GameRink data={data} game={rink} />}
          {game && session && <Counted session={session} />}
          <Control times={data.evidence?.times} game={game} />
        </>
      ),
    },
    game &&
      session &&
      teamMoments(session).length > 0 && {
        name: "Team positioning",
        sign: Waypoints,
        body: <TeamObservations session={session} surface={surface} />,
      },
    reviewed.length > 0 && {
      name: "Reviewed plays",
      sign: Clapperboard,
      fact: reviewed.length,
      body: (
        <RowList label="Reviewed plays" cells={{ last: true }}>
          {reviewed.map(({ card, jump }) => (
            <ListRow
              key={card.id}
              item={card.id}
              name={`${replayClock(jump.at)}, ${card.title}`}
              meta={card.scene?.read}
              open={
                visit && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Watch ${replayClock(jump.at)}, ${card.title}`}
                    onClick={() => visit(learningVisit(jump, card.id))}
                  />
                )
              }
            />
          ))}
        </RowList>
      ),
    },
    skill &&
      visit && {
        name: skill.title,
        sign: Gauge,
        go: () => visit({ page: "path", detail: skill.id }),
      },
    group &&
      !shared && {
        name: "Group drill",
        sign: Timer,
        fact: topics[group.key].name,
        body: (
          <div className="hone-frame__drill">
            <TeamDrill surface={surface} finding={group} />
          </div>
        ),
      },
    game &&
      cues > 0 && {
        name: "Practice cues",
        sign: Target,
        fact: cues,
        body: <GameCues surface={surface} game={game} />,
      },
    notes.length > 0 && {
      name: "Game notes",
      sign: NotebookPen,
      fact: notes.length,
      body: (
        <RowList label="Game notes">
          {notes.map((row) => (
            <ListRow
              key={row.game}
              item={row.game}
              name={`${clubDay(row.at)}, ${row.title}`}
              meta={row.note}
            />
          ))}
        </RowList>
      ),
    },
    !game &&
      sessions.length > 0 && {
        name: "Scrimmage reviews",
        sign: Trophy,
        fact: sessions.length,
        body: <Scrimmages sessions={sessions} open={open} />,
      },
    !game &&
      teamPattern(sessions) && {
        name: "Across scrimmages",
        sign: GitCompare,
        body: <CompareObservations sessions={sessions} actions={surface} />,
      },
    players && {
      name: "Player coaching",
      sign: ListChecks,
      go: () => open({ name: "players", game }),
    },
    staff &&
      clubs(data).length > 0 && {
        name: "Scouting",
        sign: Binoculars,
        go: () => open({ name: "scouting" }),
      },
    direct && {
      name: "Head to head",
      sign: Swords,
      fact: direct.name,
      go: () => open({ name: "match", id: direct.id, game }),
    },
  ];
  const ours = staff ? data.evidence?.strength?.ours : undefined;
  // Only work that exists: there is none against penalties.
  const workOnOurs = ({ key, side }: StrengthRow) => {
    if (key === "goalsAgainst" && side === "high")
      return () => practice(CLOSE_GAP, coachingSetup(CLOSE_GAP));
    if (key === "goalsFor" && side === "low" && visit)
      return () => visit({ page: "path", detail: "shooting" });
  };
  const at = day?.at ?? (lesson && !game ? lesson.startsAt : undefined);
  return (
    <ReviewFrame
      head={TEAM}
      positions={reports?.positions}
      picker={reports?.picker}
      dates={dates}
      overall={dates.length > 0}
      game={game && !day ? null : (game ?? "")}
      day={gameDays(dates.map((d) => d.at))}
      fact={
        at !== undefined
          ? clubDay(at)
          : focus
            ? reviewRange(gameDates(all))
            : undefined
      }
      findings={findings}
      selected={selected}
      pick={(key) => select({ name: "team", game, key })}
      empty={
        lost
          ? ["Finding", "unavailable"]
          : absent
            ? ["No clips", "in this game"]
            : ["No team", "clips"]
      }
      act={
        lost || absent || game
          ? everything
          : visit &&
            (staff
              ? {
                  label: MANAGE_FILM,
                  sign: Upload,
                  go: () => visit({ page: "video" }),
                }
              : {
                  label: "Drills",
                  sign: Layers,
                  go: () => visit({ page: "library" }),
                })
      }
      busy={busy}
      choose={(id) =>
        select({
          name: "team",
          game: id,
          // The skill stays where the other game shows it too.
          key: forGame(all, id).some((f) => f.key === selected)
            ? selected
            : undefined,
        })
      }
      watch={(key, id, clip) =>
        open({ name: "film", subject, key, game: id, watch: clip })
      }
      main={
        lesson && (
          <Play
            session={lesson}
            plays={plays}
            busy={busy}
            learn={surface.learn}
            watch={
              visit && (({ jump, card }) => visit(learningVisit(jump, card.id)))
            }
            replay={replay}
          />
        )
      }
      clips={lesson && <Others plays={plays} />}
      drill={
        focus &&
        ((finding) =>
          finding && (
            <TeamDrill
              surface={surface}
              finding={finding}
              game={game}
              group={shared}
              whole
            />
          ))
      }
      lead={
        !game && ours
          ? () => <Strength block={ours} work={workOnOurs} />
          : undefined
      }
      also={rows.filter((row): row is Also => !!row)}
    />
  );
}

/** The drill for one finding of the team. */
function TeamDrill({
  surface,
  finding,
  game,
  group = true,
  whole = false,
}: {
  surface: Surface;
  finding: Finding;
  game?: string;
  /** It is the one the whole group does. */
  group?: boolean;
  /** With what was seen, and practice from this film. */
  whole?: boolean;
}) {
  const { data, practice, learn } = surface;
  const topic = topics[finding.key];
  const drill = drillFor(finding.key);
  const card = whole && opportunityFor(data, subject, finding.key, game);
  return (
    <>
      {drill && (
        <header>
          <div>
            <h2>{drill.x.title}</h2>
            <p>
              {whole && group && "Group drill, "}
              {drill.x.minutes} min, {drill.x.players}
            </p>
          </div>
          <DrillPreview className="hone-frame__drill-map" x={drill.x} />
        </header>
      )}
      <p>
        {topic.action} {topic.more}
      </p>
      {drill && (
        <p className="hone-frame__drill-target">
          <strong>Target</strong>: {drill.x.target}
        </p>
      )}
      <div className="hone-frame__drill-go">
        {drill && (
          <Button
            variant={whole ? "primary" : undefined}
            onClick={() => practice(drill.i, drill.detail)}
          >
            Open drill <ArrowRight size={18} aria-hidden />
          </Button>
        )}
        {card && learn && (
          <Button onClick={() => learn(card.id)}>Practice from film</Button>
        )}
      </div>
      {whole && (
        <div className="hone-frame__drill-watch">
          <h3>What counts</h3>
          <p>{topic.observed}</p>
        </div>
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
  finding: Finding;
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
          name={`${when(g.at)}, vs ${g.title}`}
          meta={[
            g.seen > 0 ? count(g) : "No clips yet",
            g.id === data.last?.id &&
              data.last.score &&
              result(data.last.score),
          ]
            .filter(Boolean)
            .join(", ")}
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

/** What was counted in one scrimmage. */
function Counted({ session }: { session: Scrimmage }) {
  return (
    <GameFigures
      items={[
        { label: "Score", value: scoring(session).score },
        {
          label: "Length",
          value: filmClock(session.endsAt - session.startsAt),
        },
        { label: "Skaters", value: session.skaters.length },
        { label: "In their zone", value: `${session.offensive}%` },
      ]}
    />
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
    <RowList label="Scrimmage reviews" cells={{ lead: true, last: true }}>
      {sessions.map((s) => (
        <ListRow
          key={s.date}
          item={s.date}
          name={`${clubDay(s.startsAt)}, vs ${s.opponent}`}
          lead={<strong>{scoring(s).score}</strong>}
          open={
            <button
              type="button"
              onClick={() => open({ name: "team", game: scrimmageKey(s.date) })}
            />
          }
        />
      ))}
    </RowList>
  );
}
