import { useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Check,
  ClipboardList,
  Dumbbell,
  Layers,
  Play,
  Route,
  Users,
} from "lucide-react";
import { useRef } from "react";
import {
  Action,
  Actions,
  Facts,
  Foot,
  Poster,
  toast,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { refusalWords } from "../../../../packages/ui/src/states";
import { REVIEWS, TRAINING_TITLES } from "../../../../src/copy";
import { dateLabel, today } from "../../../../src/core/game-clock";
import { reviewHistory } from "../../../../src/team/coaching/review-summary";
import { scoring } from "../../../../src/team/coaching/scrimmage-review";
import {
  scrimmageKey,
  sessionJersey,
} from "../../../../src/team/coaching/scrimmage-types";
import { post } from "../../../client";
import { placeWords } from "../../../rinks/short";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { useWorkspace } from "../../../workspace";
import { type HubData, honeQuery, clock as length } from "../../hone/data";
import { StartWords } from "../../hone/drill-band";
import { HoneLink } from "../../hone/entry";
import { HoneMark } from "../../hone/mark";
import { Beside } from "./beside";
import type { Look } from "./context";
import type { LeadDrill } from "./drill";
import { ACTION, inAction, LaterAction } from "./parts";
import { markSeen } from "./seen";

/** A workout left in the middle keeps its way back. */
function ResumeWorkout({ team }: { team: string }) {
  return (
    <HoneLink className={ACTION} team={team} section="away" detail="active">
      {inAction(<Dumbbell aria-hidden />, "Resume workout")}
    </HoneLink>
  );
}

/* With Hone+: the latest film. */

export type Film = {
  data: HubData;
  session: NonNullable<HubData["scrimmages"]>["sessions"][number];
};
/** The film of the person who reads. Somebody in net has their drill instead. */
export function latestFilm(
  data: HubData | null | undefined,
  person: string,
  goalie: boolean,
): Film | null {
  const session = data?.scrimmages?.sessions[0];
  if (!data || !session) return null;
  if (data.practice?.self && data.practice.self.id !== person) return null;
  const inNet = data.practice?.position
    ? data.practice.position === "goalie"
    : goalie;
  return inNet ? null : { data, session };
}
const ownLine = ({ session }: Film) =>
  session.skaters.find(({ number }) => number === session.myNumber);
/** The scrimmage whose review is this person's own. */
export function ownReview(film: Film) {
  const { data, session } = film;
  const game = scrimmageKey(session.date);
  return ownLine(film) &&
    data.practice?.self &&
    reviewHistory(data, false)?.some(({ gameId }) => gameId === game)
    ? game
    : undefined;
}
/** Takes this film off Next. A newer session's film comes up by itself. */
function seeFilm({ data, session }: Film) {
  const undo = markSeen(data.team, session.date);
  toast("Off the list", "success", { undo });
}

const monthDay = (date: string) => dateLabel(date.slice(0, 10), today());

export function filmLook({ session }: Film): Look {
  const { score } = scoring(session);
  return {
    paint: "black",
    dress: true,
    shut: {
      sign: <HoneMark plus />,
      name: `Scrimmage ${score}`,
      fact: monthDay(session.date),
    },
    opened: {
      sign: <HoneMark plus />,
      name: "Latest scrimmage",
      fact: monthDay(session.date),
    },
  };
}

export function FilmBody({ film, turn }: { film: Film; turn: Turn }) {
  const { data, session } = film;
  const mine = ownLine(film);
  const reviewed = ownReview(film);
  const times: [string, string | number][] =
    mine && mine.shifts > 0
      ? [
          ["Ice time", length(mine.seconds)],
          [mine.shifts === 1 ? "Shift" : "Shifts", mine.shifts],
          ["Average", length(Math.round(mine.seconds / mine.shifts))],
          ["Longest", length(mine.longest)],
        ]
      : [
          ["Length", length(session.endsAt - session.startsAt)],
          ["Skaters", session.skaters.length],
        ];
  return (
    <>
      {/* The film part of web/apps/hone/film stands here: a still that plays the session. */}
      <Poster
        lede={
          mine ? sessionJersey(session, mine.number) : placeWords(session.rink)
        }
        lines={[scoring(session).score]}
        cap={0.2}
      />
      <dl className="stride-next__times">
        {times.map(([word, value]) => (
          <div key={word}>
            <dt>{word}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Foot className="stride-next__foot">
        <HoneLink
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          team={data.team}
          section="scrimmages"
          game={session.date}
          replay="0"
        >
          <Play aria-hidden /> Watch replay
        </HoneLink>
        <Actions>
          <HoneLink className={ACTION} team={data.team} section="scrimmages">
            {inAction(<Layers aria-hidden />, "Scrimmages")}
          </HoneLink>
          {reviewed && (
            <HoneLink
              className={ACTION}
              team={data.team}
              section="findings"
              game={reviewed}
            >
              {inAction(<ClipboardList aria-hidden />, REVIEWS)}
            </HoneLink>
          )}
          <Action sign={<Check aria-hidden />} onClick={() => seeFilm(film)}>
            Seen it
          </Action>
          {film.data.practice?.strength?.active && (
            <ResumeWorkout team={film.data.team} />
          )}
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Beside of="film" />
    </>
  );
}

/* Without: a drill to try. */

export const drillLook = ({ x, Picture }: LeadDrill): Look => ({
  paint: "snow",
  dress: true,
  shut: {
    sign: <Route aria-hidden />,
    name: x.title,
    art: (
      <span className="stride-next__reel">
        <Picture x={x} />
        <b>{x.minutes} min</b>
      </span>
    ),
  },
  opened: { sign: <Route aria-hidden />, name: x.skill },
});

/** The title on two lines that are about as long. */
function inTwo(title: string) {
  if (title.length < 12) return [title];
  const words = title.split(" ");
  const long = (at: number) =>
    Math.max(
      words.slice(0, at).join(" ").length,
      words.slice(at).join(" ").length,
    );
  let at = 1;
  for (let i = 2; i < words.length; i++) if (long(i) < long(at)) at = i;
  return [words.slice(0, at), words.slice(at)]
    .map((line) => line.join(" "))
    .filter(Boolean);
}

/** Keeps the drill among the person's saved ones, or takes it out. */
function SaveAction({ data, drill }: { data: HubData; drill: number }) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const sending = useRef(false);
  const saved = !!data.practice?.favorites.includes(drill);
  async function toggle() {
    if (sending.current || !data.practice) return;
    sending.current = true;
    const { queryKey } = honeQuery(guild, data.team, false);
    try {
      await client.cancelQueries({ queryKey });
      const next = await post<HubData>("/api/player/hone", guild, data.csrf, {
        team: data.team,
        action: "practice",
        revision: data.practice.revision,
        change: { op: "favorite", drill, save: !saved },
        requestId: crypto.randomUUID(),
      });
      client.setQueryData(queryKey, next);
    } catch (error) {
      toast(refusalWords(error), "error");
      await client.refetchQueries({ queryKey });
    } finally {
      sending.current = false;
    }
  }
  return (
    <Action
      sign={<Bookmark fill={saved ? "currentColor" : "none"} aria-hidden />}
      aria-pressed={saved}
      onClick={() => void toggle()}
    >
      {saved ? "Saved" : "Save"}
    </Action>
  );
}

export function DrillBody({
  drill,
  team,
  data,
  turn,
}: {
  drill: LeadDrill;
  team: string;
  data: HubData;
  turn: Turn;
}) {
  const { i, x, detail, group, planned, Picture } = drill;
  return (
    <>
      <HoneLink
        className="stride-next__drill"
        team={team}
        section={i}
        detail={detail}
      >
        <span className="sr-only">{x.title}</span>
        <Picture x={x} />
      </HoneLink>
      <Poster lines={inTwo(x.title)} cap={0.19} />
      <Facts items={[{ icon: Users, text: group }]} />
      <Foot className="stride-next__foot">
        <HoneLink
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          team={team}
          section={i}
          detail={detail}
          run={i}
        >
          <StartWords minutes={x.minutes} />
        </HoneLink>
        <Actions>
          <HoneLink
            className={ACTION}
            team={team}
            section={planned ? "plan" : "onice"}
          >
            {inAction(
              <ClipboardList aria-hidden />,
              planned ? "My plan" : TRAINING_TITLES.onice,
            )}
          </HoneLink>
          <SaveAction data={data} drill={i} />
          {data.practice?.strength?.active && <ResumeWorkout team={team} />}
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Beside of="drill" />
    </>
  );
}
