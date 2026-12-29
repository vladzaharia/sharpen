import {
  ChevronRight,
  Dumbbell,
  Swords,
  Target,
  TrafficCone,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button, Crest } from "../../../../packages/ui/src";
import {
  GAME_FOCUS,
  GAME_PREP,
  MY_FOCUS,
  ONLY_YOU_SEE_IT,
  REVIEWS,
  SCOUTING,
} from "../../../../src/copy";
import { dayAndTime } from "../../../../src/core/game-clock";
import { resultWords } from "../../../../src/core/results";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { count } from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import type { HoneGame } from "../../../../src/team/coaching/view";
import { clubDay } from "../club-zone";
import { DrillStill } from "../film/drills";
import { momentStills } from "../film/stills";
import type { HomeProps } from "../hub";
import { datedReplay, dateName } from "../one/dates";
import { Row, Rows } from "../one/row";
import { answerWords } from "../replay/answer-words";
import { Still } from "../replay/clips-list";
import { About } from "./about";
import { drillOf, latestClips, playVisit } from "./clips";
import {
  newestPlayer,
  ofTeam,
  reviewed,
  shownOn,
  startedWorkout,
  toWorkOn,
} from "./news-model";
import { useAside } from "./overview-waiting";

/** What came since the last time, the focus, and the two pages about Hone+. */
export function News(props: HomeProps) {
  return (
    <aside className="hone-overview__aside" {...useAside()}>
      <New {...props} />
      <Focus {...props} />
      <About {...props} />
    </aside>
  );
}

const Part = ({ name, children }: { name: string; children: ReactNode }) => (
  <section aria-label={name}>
    <h2 className="hone-overview__h">{name}</h2>
    {children}
  </section>
);

const session = (kind: string) =>
  kind === "scrimmage" || kind === "practice" ? kind : undefined;

const signOf = ({ title, kind, color }: HoneGame) => {
  if (kind === "practice") return <TrafficCone aria-hidden />;
  if (kind === "scrimmage") return <Swords aria-hidden />;
  return (
    <Crest team={{ name: title, colour: color ?? null }} size={44} decorative />
  );
};

const nameOf = ({ title, kind }: HoneGame) =>
  dateName({ title, session: session(kind) });

function New(props: HomeProps) {
  const { data, staff, go, visit } = props;
  const film = latestClips(data, staff);
  const play = film?.list[0];
  const own = staff ? { subject: "team" } : { subject: "personal" };
  const { next, last } = data;
  // Only another club is scouted. A player prepares for any event.
  const meets = next && staff && session(next.kind) ? undefined : next;
  const player = staff ? newestPlayer(data) : undefined;
  const habit = player
    ? undefined
    : staff
      ? ofTeam(data)
      : toWorkOn(data.evidence?.personal, trainingPosition(data, false));
  const work = staff ? undefined : startedWorkout(data);
  if (!play && !meets && !last && !habit && !player && !work)
    return (
      <Part name="New">
        <p className="hone-overview__quiet">No film yet</p>
        <Button onClick={() => go(staff ? "team" : "findings")}>
          {REVIEWS}
        </Button>
      </Part>
    );
  const has = last && reviewed(data, staff, last);
  const date = film && datedReplay(film.game);
  const kind = date && dateName(date);
  const workout = work && (
    <Row
      item="workout"
      still={<Dumbbell aria-hidden />}
      name={work.name}
      fact={work.fact}
      end="Resume"
      onOpen={() => go("away", "active")}
    />
  );
  return (
    <Part name="New">
      {play && workout && <Rows label="Workout">{workout}</Rows>}
      {film && play && date && (
        <button
          type="button"
          className="hone-overview__play"
          onClick={() => visit?.(playVisit(data, staff, film.game, play))}
        >
          <Still
            film={{ id: film.game.id }}
            at={play.decision}
            name={
              play.clip &&
              momentStills({ id: play.clip, stills: play.stills }).decision
            }
            wide
          />
          <b>{answerWords(play, play.goalie).film}</b>
          <span>
            {clubDay(date.at)}, {date.session ? kind?.toLowerCase() : kind}
          </span>
        </button>
      )}
      <Rows label="New">
        {!play && workout}
        {meets && (
          <Row
            item={meets.id}
            still={signOf(meets)}
            name={nameOf(meets)}
            fact={dayAndTime(meets.startsAt, data.now)}
            end={staff ? SCOUTING : GAME_PREP}
            onOpen={() => go(staff ? "scouting" : "prep")}
          />
        )}
        {last && (
          <Row
            item={last.id}
            still={signOf(last)}
            name={nameOf(last)}
            fact={clubDay(last.startsAt)}
            end={last.score && resultWords(...last.score)}
            note={has === false && "Not reviewed"}
            onOpen={() =>
              has === undefined
                ? go(staff ? "team" : "findings")
                : visit?.({ page: "date", game: last.id, filters: own })
            }
          />
        )}
        {habit && (
          <Row
            still={<Shown finding={habit} {...props} />}
            tab={count(habit)}
            name={topics[habit.key].name}
            fact="All dates"
            end="What to do"
            onOpen={() =>
              visit?.({
                page: "coaching",
                filters: { ...own, topic: habit.key },
              })
            }
          />
        )}
        {player && (
          <Row
            item={player.player.id}
            still={
              <b className="hone-overview__number">
                {player.player.number ?? player.player.name[0]}
              </b>
            }
            name={player.player.name}
            fact={topics[player.finding.key].name}
            end={count(player.finding)}
            onOpen={() =>
              visit?.({
                page: "date",
                game: player.game.id,
                detail: player.finding.key,
                filters: { subject: `player-${player.player.id}` },
              })
            }
          />
        )}
      </Rows>
    </Part>
  );
}

/** The newest picture of a habit; its drill stands in for one that has none. */
function Shown({
  finding,
  data,
}: Pick<HomeProps, "data"> & { finding: Finding }) {
  const game = shownOn(finding);
  const clip = game?.clips.find(({ stills }) => stills);
  const film = data.replays?.find((r) => r.game === game?.id);
  if (clip)
    return (
      <Still
        film={{ id: film?.id ?? "" }}
        at={clip.at}
        name={momentStills(clip).decision}
      />
    );
  const drill = drillOf({ key: finding.key, goalie: false })?.x;
  return drill ? <DrillStill drill={drill} cut /> : null;
}

function Focus({ data, staff, go }: HomeProps) {
  const { personal, team, cards = [] } = data.learning ?? {};
  const named = (id?: string) => cards.find((card) => card.id === id)?.title;
  if (!personal && !team && !cards.length) return null;
  const open = <ChevronRight className="hone-overview__open" aria-hidden />;
  const mine = staff ? team : personal;
  return (
    <Part name="Focus">
      <Rows label="Focus" small>
        {mine || cards[0] ? (
          <Row
            item="own"
            still={<Target aria-hidden />}
            name={named(mine?.id) ?? (staff ? GAME_FOCUS : MY_FOCUS)}
            fact={
              mine
                ? staff
                  ? `${data.name} see it`
                  : ONLY_YOU_SEE_IT
                : "Not set"
            }
            end={open}
            onOpen={() =>
              go("focus", staff && team ? "team" : (mine?.id ?? cards[0]?.id))
            }
          />
        ) : null}
        {!staff && team && (
          <Row
            item="team"
            still={<Users aria-hidden />}
            name={named(team.id) ?? GAME_FOCUS}
            fact={`${data.name} see it`}
            end={open}
            onOpen={() => go("focus", "team")}
          />
        )}
      </Rows>
    </Part>
  );
}
