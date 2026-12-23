import { useNavigate } from "@tanstack/react-router";
import { Car, DoorOpen, Goal, House, Package, Shirt } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import {
  Actions,
  Block,
  Facts,
  Foot,
  Notice,
  Poster,
  Stack,
} from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { DetailsPlace } from "../../shell/place";
import { useWorkspace } from "../../workspace";
import { usePlayerIdentity } from "../player/app";
import { isAhead } from "../player/calendar-look";
import { GameAnswer } from "../player/game-answer";
import { Late } from "../player/late";
import { kitOf, numberOf } from "../player/next/parts";
import { dayWord, scoreOf, timeParts } from "../player/next/words";
import { opponentTeam, ownTeam, previousTime } from "../player/shared";
import { feel } from "./feel";
import { canFollow } from "./plans";
import { Road } from "./road";
import { minuteAt, nightOf, timeAt } from "./road-map";
import { factsOf } from "./trip-facts";
import { tripLine, usePaints, useTripGame } from "./trip-game";
import { TripPane } from "./trip-night";
import {
  type Answerer,
  OpenGame,
  OtherTrips,
  Tools,
  type TripProps,
  WithAnswer,
} from "./trip-tools";
import {
  answerAsk,
  bagOf,
  daylight,
  holdsSpot,
  lookAt,
  type Part,
  partAt,
  partsOf,
  roomOf,
  short,
  spotWords,
  stopsOf,
  waiting,
  wordsOf,
} from "./trip-words";

const AIM: Record<Part, number> = {
  night: 0.42,
  drive: 0.3,
  arrive: 0.28,
  dressing: 0.24,
  playing: 0.4,
  home: 0.36,
};
/** How much of the screen the words may take: the road and the next parts stay in sight. */
const CAP: Record<Part, number> = {
  night: 0.13,
  drive: 0.13,
  arrive: 0.125,
  dressing: 0.13,
  playing: 0.17,
  home: 0.2,
};
const SIGNS = {
  night: <Package />,
  drive: <Car />,
  arrive: <DoorOpen />,
  dressing: <Shirt />,
  playing: <Goal />,
  home: <House />,
};

/** One trip, from the bag to the front door: the part that is now stands open on its road. */
export function TripStage(props: TripProps) {
  const { plan, options, agenda, snapshot, phone, command, blocked } = props;
  const { serverClock } = useWorkspace();
  const navigate = useNavigate();
  const me = usePlayerIdentity().data;
  const { parking } = phone.settings.trip;
  const { gameId, row, hero } = useTripGame(plan, agenda);

  const parts = useMemo(() => partsOf(plan), [plan]);
  const stops = useMemo(() => stopsOf(plan, parking), [plan, parking]);
  const now =
    useSessionClock(
      stops.map(({ at }) => ({ startsAt: at / 1000 })),
      plan.zone,
      serverClock,
      true,
    ) * 1000;
  const live = partAt(plan, now, parking);
  // Only what is looked at is kept; without it the page goes with the time.
  const [seen, setSeen] = useState<{ part: Part; at: number }>();
  const [late, setLate] = useState(false);
  const part = seen?.part ?? live;
  const isLive = part === live;
  const night = useMemo(() => nightOf(plan, parking), [plan, parking]);
  const early = part === "night" && now < night.zero + 6 * 60_000;
  const at = seen?.at ?? (early ? lookAt(plan, "night", parking) : now);
  const look = useCallback(
    (to: Part, time?: number) => {
      feel("tick");
      setLate(false);
      setSeen(
        to === live && (time === undefined || Math.abs(time - now) < 180_000)
          ? undefined
          : { part: to, at: time ?? lookAt(plan, to, parking) },
      );
    },
    [live, now, plan, parking],
  );
  const say = useCallback(
    (minute: number, bare?: boolean) => {
      const { time, suffix } = timeParts(
        timeAt(night, minute) / 1000,
        plan.zone,
      );
      return bare ? time : `${time} ${suffix}`;
    },
    [night, plan.zone],
  );
  const index = parts.indexOf(part);
  const before = parts[index - 1];
  const after = parts[index + 1];
  const ask = row && answerAsk(row, isAhead(row, now / 1000));
  const asks = ask === "first" && !plan.confirmed && live === "night";
  const again = ask === "again";
  const said = asks
    ? {
        lede: [
          dayWord(plan.start / 1000, now / 1000, plan.zone),
          plan.back !== undefined && `home ${short(plan, plan.back)}`,
        ]
          .filter(Boolean)
          .join(", "),
        big: "You in?",
        aside: undefined,
      }
    : wordsOf(plan, part, now, isLive);
  const paints = usePaints(row);
  const wrong =
    !asks &&
    spotWords(
      holdsSpot(plan.confirmed, row),
      row ? previousTime(row, plan.zone) : "",
    );
  const paint: Paint = asks
    ? paints.ask
    : row || part === "night" || part === "playing"
      ? paints[part]
      : "accent";
  const { wear } = props;
  useLayoutEffect(() => wear(paint), [paint, wear]);
  const kit = row && kitOf(row, me);
  const score = part === "home" && row?.state === "final" && scoreOf(row);
  const line = tripLine(plan, row, !!score);
  // Where the big button is not the bag, the bag has its own row; never both.
  const pack =
    plan.pack !== undefined &&
    part === "night" &&
    !asks &&
    canFollow(plan, snapshot, phone) &&
    phone.status?.following !== plan.id;
  const near =
    !!row &&
    !again &&
    !!row.mine &&
    !row.guest &&
    hero?.stage === "day" &&
    hero.game.id === row.id &&
    (part === "night" || part === "drive" || part === "arrive");
  const idle = parts.slice(index + 1, index + (pack ? 2 : 3));
  const answers = (answerer: Answerer) =>
    row && <GameAnswer row={row} now={now / 1000} answerer={answerer} />;
  const tools = (answerer?: Answerer) =>
    late && answerer ? (
      <Late answerer={answerer} close={() => setLate(false)} />
    ) : (
      <Tools
        {...props}
        part={part}
        now={now}
        isLive={isLive}
        row={row}
        gameId={gameId}
        lines={!!hero?.lineup}
        ended={!!score}
        answerer={answerer}
        answers={again && answerer ? answers(answerer) : undefined}
        kept={near && answerer ? answers(answerer) : undefined}
        late={() => setLate(true)}
      />
    );
  return (
    <>
      <div className="shell-next__jobs">
        <Stack
          label="Trip"
          open="trip"
          onOpen={(id) => {
            if (id === "bag")
              void navigate({
                to: playerPaths.schedule,
                search: (current) => ({
                  ...current,
                  preference: undefined,
                  trip: bagOf(plan),
                  kit: "bag",
                }),
              });
            else if (id && id !== "trip") look(id as Part);
          }}
        >
          {[
            <Block
              key="trip"
              id="trip"
              paint={paint}
              shut={{ sign: line.sign, name: String(line.name) }}
              opened={line}
            >
              <div className="device-trip" data-part={asks ? "ask" : part}>
                <div className="device-trip__say" key={asks ? "ask" : part}>
                  <Poster
                    lede={
                      <>
                        {said.lede}
                        {said.aside && <small>{said.aside}</small>}
                      </>
                    }
                    lines={[said.big]}
                    cap={asks ? 0.17 : CAP[part]}
                  />
                </div>
                <Road
                  night={night}
                  at={minuteAt(night, at)}
                  aim={asks ? 0.14 : AIM[part]}
                  flag={
                    asks && plan.leave !== undefined
                      ? `Leave ${short(plan, plan.leave)}`
                      : early && !seen && plan.pack !== undefined
                        ? `Pack ${short(plan, plan.pack)}`
                        : undefined
                  }
                  daylight={daylight(plan)}
                  mine={{ number: row ? numberOf(row, me) : null, colors: kit }}
                  crests={
                    row && plan.kind === "game"
                      ? [ownTeam(row), opponentTeam(row)]
                      : undefined
                  }
                  opposed={plan.kind === "game"}
                  room={roomOf(plan)}
                  say={say}
                  seek={(minute) => {
                    const time = timeAt(night, minute);
                    look(partAt(plan, time, parking), time);
                  }}
                  back={before && (() => look(before))}
                  on={after && (() => look(after))}
                />
                {props.trouble}
                {wrong && <Notice tone="warning">{wrong}</Notice>}
                <div className="device-trip__facts" key={`${part} facts`}>
                  <Facts
                    items={factsOf({ plan, part, row, hero, parking }).slice(
                      0,
                      6,
                    )}
                  />
                </div>
              </div>
              {row ? (
                <WithAnswer row={row}>
                  {(answerer) =>
                    asks ? (
                      <Foot>
                        {answers(answerer)}
                        <Actions>
                          <OpenGame id={row.id} />
                          {options.length > 1 && (
                            <OtherTrips open={() => props.open("list")} />
                          )}
                          <DetailsPlace />
                        </Actions>
                      </Foot>
                    ) : (
                      tools(answerer)
                    )
                  }
                </WithAnswer>
              ) : (
                tools()
              )}
            </Block>,
            ...(pack && plan.pack !== undefined
              ? [
                  <Block
                    key="bag"
                    id="bag"
                    paint="snow"
                    shut={{
                      sign: SIGNS.night,
                      name: "Pack my bag",
                      fact: short(plan, plan.pack),
                    }}
                  >
                    {null}
                  </Block>,
                ]
              : []),
            ...(asks || again ? [] : idle).map((next) => {
              const { name, at: time } = waiting(plan, next);
              return (
                <Block
                  key={next}
                  id={next}
                  paint={row ? paints[next] : "steel"}
                  shut={{ sign: SIGNS[next], name, fact: short(plan, time) }}
                >
                  {null}
                </Block>
              );
            }),
          ]}
        </Stack>
      </div>
      <TripPane
        plan={plan}
        stops={stops}
        now={now}
        at={at}
        look={look}
        phone={phone}
        agenda={agenda}
        snapshot={snapshot}
        command={command}
        blocked={blocked}
        others={options.filter(({ id }) => id !== plan.id)}
        choose={props.choose}
        times={() => props.open("times")}
      />
    </>
  );
}
