import { ArrowRight, Play } from "lucide-react";
import { useContext, useRef } from "react";
import { Button, ListRow, Poster, RowList } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { REVIEWS } from "../../../../src/copy";
import {
  comparisonGames,
  sampleLabel,
  unitOf,
} from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import { motion } from "../../../../src/training/motion";
import { relatedSkill } from "../../../../src/training/skills";
import { summaries } from "../../../../src/training/summary";
import { PaneContext } from "../../../shell/frame";
import { Touches } from "../../../shell/side";
import { clubDay } from "../club-zone";
import { opportunityFor } from "../learning";
import { Lesson, References, stopPlayback } from "../lesson";
import { iceStyle } from "../lesson/ice";
import { coachingSetup, drillFor } from "../training-choice";
import { Band, type Head, MINE, Rink, TEAM } from "./band";
import { History } from "./clips";
import {
  count,
  counter,
  forGame,
  type Page,
  type ReviewProps,
  resolve,
  type Subject,
  type Surface,
} from "./model";

type Read = { finding: Finding; subject: Subject; game?: string };
type Open = Surface["open"];
type Practice = Surface["practice"];

export function FindingTitle({ finding }: { finding: Finding }) {
  return (
    <div className="hr-spread hr-title">
      <h2>{topics[finding.key].name}</h2>
      <strong className="hr-count">{count(finding)}</strong>
    </div>
  );
}

export function Drill({
  drill,
  practice,
  setup,
  group,
}: {
  drill: number;
  group?: string;
  setup?: ReturnType<typeof drillFor>;
  practice: Practice;
}) {
  const info = setup?.x ?? summaries[drill];
  if (!info) return null;
  return (
    <Button
      variant="primary"
      onClick={() => {
        stopPlayback();
        practice(drill, setup?.detail ?? coachingSetup(drill));
      }}
    >
      {info.title}
      {group && ` · ${group}`}
      <ArrowRight size={17} aria-hidden />
    </Button>
  );
}

export function Examples({
  subject,
  finding,
  game,
  open,
}: Read & { open: Open }) {
  return (
    <Button
      variant="quiet"
      className="hr-link"
      onClick={() => open({ name: "film", subject, key: finding.key, game })}
    >
      <Play size={16} aria-hidden />
      Examples
    </Button>
  );
}

export function ReadRows({
  items,
  label,
  open,
  mode = "action",
}: {
  items: Read[];
  label: string;
  open: Open;
  mode?: "action" | "observed" | "before" | "bench" | "after";
}) {
  if (!items.length) return null;
  return (
    <RowList label={label} cells={{ last: true }}>
      {items.map(({ finding, subject, game }) => {
        const topic = topics[finding.key];
        const answer = counter(finding.key, subject) ?? topic;
        const bench = mode === "bench";
        const cue = mode === "observed" ? topic.observed : answer.action;
        return (
          <ListRow
            key={`${subject.kind}-${finding.key}`}
            item={`${subject.kind}-${finding.key}`}
            name={
              <span className="hr-spread">
                <strong>{topic.name}</strong>
                {!bench && <span className="hr-count">{count(finding)}</span>}
              </span>
            }
            meta={
              <>
                {!bench && (
                  <span className="hr-meta">
                    {unitOf(finding.key, finding.seen)}
                  </span>
                )}
                {mode === "before" && (
                  <span className="hr-body">{topic.observed}</span>
                )}
                <span className="hr-body">{cue}</span>
                {(bench || mode === "before") && topic.more && (
                  <span className="hr-meta">{topic.more}</span>
                )}
                {mode === "after" && (
                  <span className="hr-meta">
                    {summaries[answer.drill]?.title}
                  </span>
                )}
              </>
            }
            open={
              <button
                type="button"
                onClick={() =>
                  open({ name: "film", subject, key: finding.key, game })
                }
              />
            }
          />
        );
      })}
    </RowList>
  );
}

export function Findings({
  title,
  subject,
  findings,
  game,
  open,
  observed = false,
}: {
  title: string;
  subject: Subject;
  findings: Finding[];
  game?: string;
  open: Open;
  observed?: boolean;
}) {
  if (!findings.length) return null;
  return (
    <section className="hr-tight">
      <h2>{title}</h2>
      <ReadRows
        items={findings.map((finding) => ({ finding, subject, game }))}
        label={title}
        open={open}
        mode={observed ? "observed" : "action"}
      />
    </section>
  );
}

export function Film({
  page,
  surface,
  clip,
}: {
  page: Extract<Page, { name: "film" }>;
  surface: Surface;
  clip: ReviewProps["clip"];
}) {
  const root = useRef<HTMLDivElement>(null);
  const wide = !!useContext(PaneContext)?.pane;
  const { data, staff, report, practice } = surface;
  const { key, subject, game } = page;
  const { title, findings } = resolve(data, subject);
  const card = opportunityFor(data, subject, key, game);
  const history = findings?.find((f) => f.key === key);
  const finding = history && forGame([history], game)[0];
  const own = subject.kind === "personal";
  const at: Head = { id: own ? MINE.id : TEAM.id, title: "Film room" };
  if (!title || !history || !finding)
    return (
      <div className="hone-frame hr-film" style={iceStyle}>
        <Band head={at} paint="steel">
          <Rink />
          <Poster lines={["Observation", "unavailable"]} cap={0.16} />
          <Button
            variant="primary"
            size="big"
            className="hone-frame__act"
            onClick={() => surface.open({ name: own ? "review" : "team" })}
          >
            {own ? REVIEWS : TEAM.title}
          </Button>
        </Band>
      </div>
    );
  const topic = topics[key];
  const pair = motion[topic.scheme];
  const scouting = subject.kind === "scout";
  const absent = scouting && !finding.hits;
  const goalie = counter(key, subject);
  const { action, drill } = goalie ?? topic;
  const setup = drillFor(key, !!goalie);
  const skill =
    (subject.kind === "personal" || subject.kind === "player") &&
    relatedSkill(drill, topic.kind === "goalie");
  const response = goalie
    ? "In net"
    : scouting
      ? "How to counter"
      : subject.kind === "matchup"
        ? "Next matchup"
        : subject.kind === "team"
          ? "Team adjustment"
          : "Next shift";
  const first = finding.games[0];
  const scope = game && first ? clubDay(first.at) : sampleLabel(finding);
  const pauseFilm = () => root.current?.querySelector("video")?.pause();

  const watch = [topic.more, pair?.drill === drill && pair.transfer].filter(
    Boolean,
  );
  const side = (
    <div className="hone-frame__side hr-film-side" style={iceStyle}>
      <section className="hone-frame__drill" aria-label="Drill">
        <Drill practice={practice} drill={drill} setup={setup} />
        {!absent && card && surface.learn && (
          <Button onClick={() => surface.learn?.(card.id)}>
            Practice from film
          </Button>
        )}
        {skill && surface.visit && (
          <Button
            onClick={() => surface.visit?.({ page: "path", detail: skill.id })}
          >
            {skill.title}
            <ArrowRight size={16} aria-hidden />
          </Button>
        )}
      </section>
      {watch.length > 0 && (
        <div className="hone-frame__drill-watch">
          <h3>What to watch for</h3>
          {watch.map((line) => (
            <p key={String(line)}>{line}</p>
          ))}
        </div>
      )}
      <details className="hr-references" onToggle={stopPlayback}>
        <summary>Videos and guides</summary>
        <References i={drill} x={setup?.x} />
      </details>
    </div>
  );

  return (
    <div className="hone-frame hr-film" ref={root} style={iceStyle}>
      <Band head={at} paint="plus" fact={count(finding)}>
        <div className="hr-finding">
          <h2>{topic.name}</h2>
          <p className="hr-whose">
            {title} · {scope}
          </p>
          <div className="hone-frame__rate hr-count">
            <Poster lines={[count(finding)]} cap={0.4} />
          </div>
          <p className="hr-whose">{unitOf(finding.key, finding.seen)}</p>
          <h3>What counts</h3>
          <p>{topic.observed}</p>
          {absent ? (
            <p>
              {game
                ? "No matching plays in this game."
                : "No matching plays in these games."}
            </p>
          ) : (
            <>
              <h3>{response}</h3>
              <p>{action}</p>
            </>
          )}
        </div>
      </Band>
      <div className="hr-film-main" {...paintProps("black")}>
        <section
          className="hr-teaching"
          onFocusCapture={pauseFilm}
          onPointerDownCapture={pauseFilm}
        >
          <h2>Teaching example</h2>
          {goalie && (
            <div>
              <h3>Skater response</h3>
              <p>{topic.action}</p>
            </div>
          )}
          {pair ? (
            <Lesson
              pair={pair}
              labels={[scouting ? "Counter" : "Repeat", "Avoid"]}
            />
          ) : (
            <p>Teaching example unavailable</p>
          )}
        </section>
        <History
          finding={{ ...history, games: comparisonGames(history, game) }}
          clip={clip}
          jump={
            game && page.watch && first?.clips.some((c) => c.id === page.watch)
              ? { game, clip: page.watch }
              : undefined
          }
          report={!staff && own ? report : undefined}
        />
      </div>
      {wide ? (
        <Touches of={at.id} title={at.title} paint="plus" beside>
          {side}
        </Touches>
      ) : (
        <div className="hone-frame__below" {...paintProps("black")}>
          {side}
        </div>
      )}
    </div>
  );
}
