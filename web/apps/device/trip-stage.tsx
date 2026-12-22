import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlarmClock,
  Beer,
  Car,
  ClipboardList,
  Clock3,
  DoorOpen,
  Goal,
  House,
  Info,
  List,
  Map as MapIcon,
  MapPin,
  Navigation,
  Package,
  Shirt,
  Smartphone,
  SquareParking,
  Timer,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import {
  Action,
  Actions,
  Block,
  type Fact,
  Facts,
  Foot,
  Notice,
  Poster,
  Stack,
} from "../../../packages/ui/src";
import { Button, buttonClass } from "../../../packages/ui/src/buttons";
import type { Paint } from "../../../packages/ui/src/paint";
import { RUNNING_LATE, runningLateWords } from "../../../src/copy";
import { rinkGuideFor } from "../../../src/core/rink-guides";
import type { Agenda, Plan, Snapshot } from "../../../src/mobile/model";
import { mapDirections } from "../../rinks/navigation";
import { playerPaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { DetailsPlace } from "../../shell/place";
import { useWorkspace } from "../../workspace";
import { gameQuery, type PlayerGameRow } from "../player/api";
import { usePlayerIdentity } from "../player/app";
import { GameAnswer } from "../player/game-answer";
import { GameDetailsLink } from "../player/game-link";
import { Late, lateNow } from "../player/late";
import {
  ACTION,
  Face,
  gameLine,
  inAction,
  kitOf,
  myPaint,
  numberOf,
  placeFacts,
  spotFact,
} from "../player/next/parts";
import { dayWord, scoreOf, teamPaint, timeParts } from "../player/next/words";
import { opponentTeam, ownTeam, useAnswerer } from "../player/shared";
import type { Phone } from "./context";
import { feel } from "./feel";
import type { useCommand } from "./phone";
import { canEstimate, canFollow, followLabel } from "./plans";
import { Road } from "./road";
import { minuteAt, nightOf, timeAt } from "./road-map";
import { PlanSign, planName } from "./trip-list";
import { TripPane } from "./trip-night";
import {
  daylight,
  jerseyWords,
  lookAt,
  type Part,
  partAt,
  partsOf,
  roomOf,
  short,
  startWord,
  stopsOf,
  waiting,
  wordsOf,
} from "./trip-words";

const BIG = buttonClass({ variant: "primary", size: "big", wide: true });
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
type Answerer = ReturnType<typeof useAnswerer>;
/** My answer belongs to a game; the other trips have none. */
function WithAnswer({
  row,
  children,
}: {
  row: PlayerGameRow;
  children: (answerer: Answerer) => ReactNode;
}) {
  return children(useAnswerer(row));
}

export type TripProps = {
  plan: Plan;
  options: Plan[];
  agenda: Agenda;
  snapshot: Snapshot;
  phone: Phone;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
  /** What is wrong with this trip, said under the road. */
  trouble: ReactNode;
  /** The header lies on the paint of the part. */
  wear: (paint: Paint) => void;
  open: (page: "drive" | "list" | "times") => void;
  choose: (id: string) => void;
};

/** One trip, from the bag to the front door: the part that is now stands open on its road. */
export function TripStage(props: TripProps) {
  const { plan, options, agenda, snapshot, phone, command, blocked } = props;
  const { guild, serverClock } = useWorkspace();
  const navigate = useNavigate();
  const me = usePlayerIdentity().data;
  const { parking } = phone.settings.trip;
  const gameId = agenda.entries.find((e) => e.plan.id === plan.id)?.gameId;
  const read = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: !!gameId,
  }).data;
  const row = read?.game.id === gameId ? read?.game : undefined;
  const hero = row && read?.hero;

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
  const asks =
    !!row && !plan.confirmed && !row.guest && !row.mine && live === "night";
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
  const paint: Paint = asks
    ? paints.ask
    : row || part === "night" || part === "playing"
      ? paints[part]
      : "accent";
  const { wear } = props;
  useLayoutEffect(() => wear(paint), [paint, wear]);
  const kit = row && kitOf(row, me);
  const score = part === "home" && row?.state === "final" && scoreOf(row);
  const line = row
    ? gameLine(row, score ? <Final row={row} /> : undefined)
    : {
        sign: <PlanSign plan={plan} />,
        name: planName(plan),
        fact: (
          <Face
            at={plan.start / 1000}
            zone={plan.zone}
            word={startWord(plan)}
          />
        ),
      };
  const pack = plan.pack !== undefined && part === "night" && !asks;
  const idle = parts.slice(index + 1, index + (pack ? 2 : 3));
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
        lines={!!hero?.lineup}
        ended={!!score}
        answerer={answerer}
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
                  trip: undefined,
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
                {!plan.confirmed && !asks && (
                  <Notice tone="warning">Your spot isn’t confirmed.</Notice>
                )}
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
                        <GameAnswer
                          row={row}
                          now={now / 1000}
                          answerer={answerer}
                        />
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
            ...(asks ? [] : idle).map((next) => {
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

const Final = ({ row }: { row: PlayerGameRow }) => {
  const score = scoreOf(row);
  if (!score) return null;
  const { home, away } = score;
  const [ours, theirs] = row.home === false ? [away, home] : [home, away];
  return (
    <span className="device-trip__final">
      <b>
        {ours}–{theirs}
      </b>
      <small>{ours > theirs ? "Won" : ours < theirs ? "Lost" : "Tied"}</small>
    </span>
  );
};

/** The night wears my team: its dark on the road, its light at the rink. */
function usePaints(row?: PlayerGameRow): Record<Part | "ask", Paint> {
  const me = usePlayerIdentity().data;
  return useMemo(() => {
    const team = row ? myPaint(row, me) : "steel";
    const dark: Paint =
      typeof team === "string" ? team : { ...team, deep: true };
    return {
      ask: teamPaint(row?.opponentColor),
      night: "accent",
      drive: dark,
      arrive: team,
      dressing: "accent",
      playing: "snow",
      home: dark,
    };
  }, [row, me]);
}

function factsOf({
  plan,
  part,
  row,
  hero,
  parking,
}: {
  plan: Plan;
  part: Part;
  row?: PlayerGameRow;
  hero?: Parameters<typeof placeFacts>[0]["hero"];
  parking: number;
}): Fact[] {
  const time = (at: number) => short(plan, at);
  const [rink] = row
    ? placeFacts({ game: row, hero } as Parameters<typeof placeFacts>[0], {
        className: "device-trip__place",
        origin: "schedule",
      })
    : [];
  const place: Fact[] = rink
    ? [rink]
    : plan.place
      ? [{ icon: MapPin, text: plan.place }]
      : [];
  const room = roomOf(plan);
  const rooms: Fact[] = room
    ? [{ icon: DoorOpen, text: `Locker room ${room}` }]
    : [];
  const wear = jerseyWords(plan);
  const jersey: Fact[] = wear ? [{ icon: Shirt, text: wear }] : [];
  const dressed: Fact[] =
    plan.dress === undefined
      ? []
      : [{ icon: Clock3, text: `Dressed by ${time(plan.dress)}` }];
  const home: Fact[] =
    plan.back === undefined
      ? []
      : [{ icon: House, text: `Home ${time(plan.back)}` }];
  const duty: Fact[] = (plan.duties ?? [])
    .slice(0, 1)
    .map((text) =>
      /^beer$/i.test(text)
        ? { icon: Beer, text: "Beer is on you" }
        : { icon: ClipboardList, text },
    );
  const spot = row ? spotFact(row) : [];
  const drive =
    plan.leave === undefined || plan.arrive === undefined
      ? 0
      : (plan.arrive - plan.leave) / 60_000 - parking;
  const driving: Fact[] = drive
    ? [{ icon: Car, text: `${drive} min drive` }]
    : [];
  switch (part) {
    case "night":
      return [
        ...place,
        ...rooms,
        ...(plan.arrive === undefined
          ? []
          : [{ icon: Clock3, text: `Arrive ${time(plan.arrive)}` }]),
        ...jersey,
        ...driving,
        ...home,
      ];
    case "drive":
      return [
        ...place,
        ...(parking
          ? [{ icon: SquareParking, text: `${parking} min to park` }]
          : []),
        ...dressed,
        ...(duty.length ? duty : rooms),
      ];
    case "arrive":
      return [...place, ...dressed, ...jersey, ...duty];
    case "dressing":
      return [...jersey, ...spot, ...dressed, ...(spot.length ? duty : rooms)];
    case "playing":
      return [...place, ...home, ...jersey, ...spot];
    case "home":
      return [...place, ...driving, ...duty];
  }
}

const OpenGame = ({ id }: { id: string }) => (
  <GameDetailsLink className={ACTION} origin="schedule" gameId={id} guide>
    {inAction(<Info aria-hidden />, "Open game")}
  </GameDetailsLink>
);
const OtherTrips = ({ open }: { open: () => void }) => (
  <Action sign={<List aria-hidden />} onClick={open}>
    Trips
  </Action>
);

/** The one thing to do now, and what else helps in this part. */
function Tools({
  plan,
  options,
  phone,
  snapshot,
  command,
  blocked,
  open,
  part,
  now,
  isLive,
  row,
  lines,
  ended,
  answerer,
  late,
}: TripProps & {
  part: Part;
  now: number;
  isLive: boolean;
  row?: PlayerGameRow;
  lines: boolean;
  ended: boolean;
  answerer?: Answerer;
  late: () => void;
}) {
  const { run, pending } = command;
  const follows = phone.status?.following === plan.id;
  const mayFollow = canFollow(plan, snapshot, phone);
  const follow = () => void run("follow", { plan: plan.id, enabled: !follows });
  const guide = rinkGuideFor(plan.place);
  const ways = !!plan.place && phone.supports("directions");
  const map =
    !ways && guide
      ? mapDirections(
          guide,
          "drive",
          /iPhone|iPad|Mac/.test(navigator.userAgent) ? "apple" : "google",
        )
      : undefined;
  const direct = () => void run("directions", { plan: plan.id });
  const bag = (className: string, inside: ReactNode) => (
    <Link
      className={className}
      to={playerPaths.schedule}
      search={(current) => ({
        ...current,
        preference: undefined,
        trip: undefined,
        kit: "bag",
      })}
    >
      {inside}
    </Link>
  );
  const game = (words: string) =>
    row ? (
      <GameDetailsLink className={BIG} origin="schedule" gameId={row.id} guide>
        {words}
      </GameDetailsLink>
    ) : null;
  const wayMain =
    ways || map ? (
      map ? (
        <a className={BIG} href={map} target="_blank" rel="noreferrer">
          <Navigation aria-hidden /> Directions
        </a>
      ) : (
        <Button
          variant="primary"
          size="big"
          wide
          disabled={blocked}
          onClick={direct}
        >
          <Navigation aria-hidden /> Directions
        </Button>
      )
    ) : null;
  const wayAct = (words: string) =>
    map ? (
      <Action sign={<Navigation aria-hidden />} href={map}>
        {words}
      </Action>
    ) : ways ? (
      <Action
        sign={<Navigation aria-hidden />}
        disabled={blocked}
        onClick={direct}
      >
        {words}
      </Action>
    ) : null;
  const followMain = mayFollow && !follows && part === "night" && (
    <Button
      variant="primary"
      size="big"
      wide
      disabled={blocked}
      onClick={follow}
    >
      {followLabel(phone, plan)}
    </Button>
  );
  const main =
    part === "night" ? (
      followMain || bag(BIG, "Pack my bag")
    ) : part === "drive" ? (
      wayMain || game("Open game")
    ) : part === "arrive" ? (
      row && guide ? (
        <GameDetailsLink
          className={BIG}
          origin="schedule"
          gameId={row.id}
          venue
        >
          <MapIcon aria-hidden /> Show me the way
        </GameDetailsLink>
      ) : (
        game("Open game")
      )
    ) : part === "dressing" ? (
      game(lines ? "See the lines" : "Open game")
    ) : (
      game(ended ? "See the recap" : "Open game")
    );
  const answered = answerer?.row;
  const mayBeLate =
    isLive &&
    (part === "drive" || part === "arrive") &&
    answered?.mine?.status === "in";
  return (
    <Foot>
      {main}
      <Actions>
        {mayBeLate && answered && (
          <Action sign={<AlarmClock aria-hidden />} onClick={late}>
            {lateNow(answered)
              ? runningLateWords(answered.mine?.runningLate?.minutes ?? null)
              : RUNNING_LATE}
          </Action>
        )}
        {(part === "night" || part === "drive") && canEstimate(plan, now) && (
          <Action
            sign={<Timer aria-hidden />}
            disabled={!!pending}
            onClick={() => open("drive")}
          >
            Drive time
          </Action>
        )}
        {part === "night" && wayAct("Directions")}
        {part === "home" && !!row && wayAct("Directions")}
        {part === "arrive" && row && guide && <OpenGame id={row.id} />}
        {part === "arrive" &&
          bag(ACTION, inAction(<Package aria-hidden />, "My bag"))}
        {part === "dressing" && row && guide && (
          <GameDetailsLink
            className={ACTION}
            origin="schedule"
            gameId={row.id}
            venue
          >
            {inAction(<MapIcon aria-hidden />, "Rink guide")}
          </GameDetailsLink>
        )}
        {mayFollow && !followMain && part !== "arrive" && (
          <Action
            sign={<Smartphone aria-hidden />}
            disabled={blocked}
            onClick={follow}
          >
            {follows ? "Stop following" : followLabel(phone, plan)}
          </Action>
        )}
        {part === "night" && options.length > 1 && (
          <OtherTrips open={() => open("list")} />
        )}
        <DetailsPlace />
      </Actions>
    </Foot>
  );
}
