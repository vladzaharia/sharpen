import { useQuery } from "@tanstack/react-query";
import {
  BookOpenText,
  ChevronRight,
  LockKeyhole,
  Target,
  Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button, Crest } from "../../../../packages/ui/src";
import {
  GAME_FOCUS,
  GAME_PREP,
  HONE_PRIVACY_CHANGED,
  MY_FOCUS,
  ONLY_YOU_SEE_IT,
  PRIVACY,
  REVIEWS,
  SCOUTING,
} from "../../../../src/copy";
import { dayAndTime } from "../../../../src/core/game-clock";
import { resultWords } from "../../../../src/core/results";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { count } from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import type { HoneGame } from "../../../../src/team/coaching/view";
import { appHref } from "../../../client";
import { useMedia } from "../../../shell/standing";
import { ExternalLink } from "../../../workspace";
import { clubDay } from "../club-zone";
import { DrillStill } from "../film/drills";
import { momentStills } from "../film/stills";
import type { HomeProps } from "../hub";
import { datedReplay, dateName } from "../one/dates";
import { Row, Rows } from "../one/row";
import { privacyChanged, privacyQuery } from "../privacy-read";
import { answerWords } from "../replay/answer-words";
import { Still } from "../replay/clips-list";
import { drillOf, latestClips } from "./clips";
import {
  newestPlayer,
  ofTeam,
  reviewed,
  shownOn,
  toWorkOn,
} from "./news-model";

/** What came since the last time, the focus, and the two pages about Hone+. */
export function News(props: HomeProps) {
  // Beside the drill it carries the right end of the header.
  const wide = useMedia("(min-width: 75em)");
  return (
    <aside className="hone-over__aside" data-head={wide ? "ground" : undefined}>
      <New {...props} />
      <Focus {...props} />
      <About {...props} />
    </aside>
  );
}

const Part = ({ name, children }: { name: string; children: ReactNode }) => (
  <section aria-label={name}>
    <h2 className="hone-over__h">{name}</h2>
    {children}
  </section>
);

const session = (kind: string) =>
  kind === "scrimmage" || kind === "practice" ? kind : undefined;

const crest = ({ opponent, color }: HoneGame) =>
  opponent && (
    <Crest
      team={{ name: opponent, colour: color ?? null }}
      size={44}
      decorative
    />
  );

function New(props: HomeProps) {
  const { data, staff, go, visit } = props;
  const film = latestClips(data, staff);
  const play = film?.list[0];
  const own = staff ? { subject: "team" } : { subject: "personal" };
  const { next, last } = data;
  const meets = next && !session(next.kind) ? next : undefined;
  const player = staff ? newestPlayer(data) : undefined;
  const habit = player
    ? undefined
    : staff
      ? ofTeam(data)
      : toWorkOn(data.evidence?.personal, trainingPosition(data, false));
  if (!play && !meets && !last && !habit && !player)
    return (
      <Part name="New">
        <p className="hone-over__quiet">No film yet</p>
        <Button onClick={() => go(staff ? "team" : "findings")}>
          {REVIEWS}
        </Button>
      </Part>
    );
  const has = last && reviewed(data, staff, last);
  const date = film && datedReplay(film.game);
  const kind = date && dateName(date);
  return (
    <Part name="New">
      {film && play && date && (
        <button
          type="button"
          className="hone-over__play"
          onClick={() =>
            visit?.({
              page: "date",
              game: film.game.game,
              detail: play.key,
              filters: own,
              ...(play.clip && { watch: play.clip }),
            })
          }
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
        {meets && (
          <Row
            item={meets.id}
            still={crest(meets)}
            name={meets.opponent || meets.title}
            fact={dayAndTime(meets.startsAt, data.now)}
            end={staff ? SCOUTING : GAME_PREP}
            onOpen={() => go(staff ? "scouting" : "prep")}
          />
        )}
        {last && (
          <Row
            item={last.id}
            still={crest(last)}
            name={dateName({
              title: last.opponent || last.title,
              session: session(last.kind),
            })}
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
              <b className="hone-over__number">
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
  const open = <ChevronRight className="hone-over__open" aria-hidden />;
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

/** The guide and the addendum, or the word that it changed. */
function About({ data: { guildId }, staff, go }: HomeProps) {
  const { data } = useQuery(privacyQuery(guildId, staff));
  const open = () => go("privacy");
  return (
    <div className="hone-over__about">
      <ExternalLink
        href={appHref(`/docs/hone+/${staff ? "captain" : "player"}`)}
      >
        <BookOpenText aria-hidden /> Hone+ guide
      </ExternalLink>
      <button type="button" onClick={open}>
        <LockKeyhole aria-hidden /> {PRIVACY}
      </button>
      {data && privacyChanged(data) && (
        <div className="hone-over__changed" role="status">
          <p>{HONE_PRIVACY_CHANGED}</p>
          <Button onClick={open}>Read</Button>
        </div>
      )}
    </div>
  );
}
