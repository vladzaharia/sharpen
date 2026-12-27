import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  MessageCircle,
  NotebookPen,
  UserCheck,
  Users,
} from "lucide-react";
import { type ComponentProps, type ReactElement, useState } from "react";
import {
  Actions,
  Block,
  Foot,
  Plate,
  Stack,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { RULEBOOK, WATCH_HEADING } from "../../../../src/copy";
import { dayLabel } from "../../../../src/core/game-clock";
import { gameStage } from "../../../brand";
import { DetailsPlace } from "../../../shell/place";
import { Styles } from "../../../shell/styles";
import { plural } from "../../../team/format";
import { Badge } from "../../../ui";
import { PhoneButton } from "../../device/phone";
import { untilLine } from "../../player/game/words";
import { RulebookLink } from "../../rulebook-link";
import { useRollRows } from "../attendance";
import {
  BenchPage,
  ChangeGame,
  homeOf,
  paintOf,
  playedOn,
  useTabLink,
  Ways,
} from "../bench";
import type { Home } from "../data";
import { type Day, DayProvider, type Night } from "../day/context";
import { DutyTask } from "../day/duty-task";
import { Duties } from "../day/groups";
import { ACTION, gameLine, inAction, TheirCrest } from "../day/parts";
import { apart, dayWord, isPractice, teamPaint, titleOf } from "../day/words";
import { useDuties } from "../duties";
import type { ScreenProps } from "../frame";
import { useGameActions } from "../game-actions";
import { GameExtras, GameNoticeFor } from "../game-extras";
import { heroMatchup } from "../hero";
import type { DayGame } from "../jobs";
import type { GameStep } from "../steps";
import { CameBody, hasNight, NightBody, nightWords } from "./after";
import { Face, ON_ICE } from "./face";
import styles from "./game.css?url";
import { LineupBody, WhoIsIn } from "./lineup";
import { announced, skatersOf } from "./places";
import { lineupWay, StartBody } from "./start";
import { LastTime, Leaders } from "./them";
import { lineupTitle, standOf } from "./words";

type Part = ComponentProps<typeof Block>;

/** The page a block leads to, and the page's details on a phone. */
function Way({
  to,
  name,
}: {
  to: ReturnType<ReturnType<typeof useTabLink>>;
  name: string;
}) {
  return (
    <Foot className="rally-game__edit">
      <Link className={buttonClass({ variant: "primary" })} {...to}>
        {name}
      </Link>
      <Actions>
        <DetailsPlace />
      </Actions>
    </Foot>
  );
}

/** One game with everything about it, whenever it is and whatever became of it. */
export function GameDetails(props: ScreenProps) {
  const { game: own, guild, online, time, ops } = props;
  const game = own as unknown as DayGame;
  const now = time.nowMs / 1000;
  const practice = isPractice(own);
  const stand = standOf(
    {
      stage: gameStage({
        ...heroMatchup(own),
        startsAt: own.startsAt,
        endsAt: own.endsAt,
        timeZone: own.timeZone,
        now,
        practice,
      }),
      result: own.result,
      practice,
    },
    now >= own.startsAt,
  );
  const over = stand.kind === "played";
  const off = stand.kind === "off";
  const home = {
    ...homeOf(props),
    viewer: own.viewer,
    csrf: own.csrf,
  } as Home;
  const duties = useDuties({
    guild,
    team: own.teamId,
    gameId: own.id,
    people: own.people,
  });
  const [duty, setDuty] = useState<string>();
  const [open, setOpen] = useState("game");
  const { restore, layers } = useGameActions(props);
  const roll = useRollRows(props);
  const to = useTabLink(props);
  const places = announced({ game: own, ops });
  const day: Day = {
    home,
    guild,
    online,
    now,
    zone: own.timeZone,
    plus: own.team?.hone === "plus",
    night: { props, game, duties, give: setDuty } as unknown as Night,
  };

  const paint = paintOf(props);
  const word = stand.kind === "off" || stand.kind === "played" ? stand : null;
  const title = lineupTitle({
    enabled: own.lineupEnabled !== false,
    roster: own.roster,
    over,
    off,
  });
  const inside = !own.roster && !over;
  // A game that was called off still says who had said yes.
  const lined =
    title &&
    (own.roster || (inside && (!off || Boolean(own.fallbackLineup?.length))));
  /** How many came: before anybody is marked or the call is closed it has nothing to say here. */
  const came =
    over &&
    roll.ids.length > 0 &&
    (own.rollCall.at || roll.ids.some((id) => roll.statusOf(id))) &&
    String(
      roll.ids.filter((id) =>
        ["here", "late"].includes(roll.statusOf(id) ?? ""),
      ).length,
    );
  const slabs: GameStep[] = [
    ...(lined ? ["lineup" as const] : []),
    ...(came ? ["roll" as const] : []),
  ];
  const parts: Part[] = [
    {
      id: "game",
      paint: off ? "steel" : paint,
      cover: (
        <Face
          game={game}
          home={home}
          stand={stand}
          open={(name) => (
            <ChangeGame props={props} className="rally-game__them">
              {name}
            </ChangeGame>
          )}
        />
      ),
      shut: gameLine(
        game,
        home,
        over ? { fact: stand.seam } : off ? { fact: stand.word } : {},
      ),
      opened: {
        // A day of the month alone means this week.
        name:
          Math.abs(own.startsAt - now) > 6 * 86_400
            ? dayLabel(own.startsAt, Date.now() / 1000, own.timeZone)
            : over
              ? playedOn(own)
              : dayWord(own.startsAt, now, own.timeZone),
        fact: word
          ? word.kind === "played" && word.word === word.seam
            ? undefined
            : word.word
          : stand.kind === "on"
            ? "On now"
            : untilLine(own.startsAt, now, own.timeZone),
      },
      children: (
        <StartBody
          props={props}
          stand={stand}
          restore={restore}
          slabs={slabs}
        />
      ),
    },
  ];
  if (over && hasNight(props))
    parts.push({
      id: "night",
      paint: "black",
      shut: {
        sign: <NotebookPen aria-hidden />,
        ...nightWords(props),
      },
      children: (
        <>
          <NightBody props={props} places={places} />
          <Way to={to("after")} name="Wrap-up" />
        </>
      ),
    });
  if (came) {
    const { rollCall } = own;
    parts.push({
      id: "came",
      paint: "steel",
      shut: {
        sign: <UserCheck aria-hidden />,
        name: "Roll call",
        fact: [`${came} of ${roll.ids.length}`, rollCall.at && rollCall.by]
          .filter(Boolean)
          .join(", "),
      },
      children: (
        <>
          <CameBody props={props} />
          <Way to={to("roll")} name="Edit roll call" />
        </>
      ),
    });
  }
  if (title && lined) {
    const { forwards, defenders } = skatersOf(places, own.answers);
    const line = {
      sign: (<Users aria-hidden />) as ReactElement,
      name: title,
      fact: own.roster ? plural(forwards + defenders, "skater") : undefined,
    };
    parts.push({
      id: "lineup",
      paint: "snow",
      shut: line,
      opened: {
        ...line,
        fact: own.roster?.staged ? (
          <Badge tone="warning">
            {plural(own.roster.staged, "unpublished change")}
          </Badge>
        ) : (
          line.fact
        ),
      },
      children: (
        <>
          <LineupBody props={props} places={places} over={over} />
          {inside && <WhoIsIn game={own} />}
          {time.beforeStart ? (
            <Way to={to("lineup")} name={lineupWay(own)} />
          ) : (
            !off && <Way to={to("lineup")} name="Open lineup" />
          )}
        </>
      ),
    });
  }
  const meetings = own.meetings ?? [];
  if (time.beforeStart && (own.watch.length > 0 || meetings.length > 0))
    parts.push({
      id: "them",
      paint: apart(teamPaint(own.opponentColor as string | null), paint),
      shut: {
        sign: <TheirCrest game={game} />,
        name: own.watch.length ? WATCH_HEADING : "Last time",
        fact: own.watch.length > 0 && (
          <span className="rally-game__stars">
            {own.watch
              .slice(0, 3)
              .map(
                ({ name, number }) =>
                  number && <Plate key={name} number={number} size={28} />,
              )}
          </span>
        ),
      },
      children: (
        <>
          <Leaders
            rows={own.watch}
            color={own.opponentColor as string | null}
          />
          <LastTime rows={meetings} crest={<TheirCrest game={game} />} />
          <Way to={to("lineup")} name={lineupWay(own)} />
        </>
      ),
    });

  const shown = parts.some(({ id }) => id === open) ? open : "game";
  return (
    <DayProvider value={day}>
      <BenchPage
        props={props}
        own
        title={titleOf(own)}
        // The cover is a picture in both teams' colors, so the header on it is white.
        paint={
          shown === "game"
            ? "black"
            : (parts.find(({ id }) => id === shown)?.paint ?? paint)
        }
        side={
          <>
            <PhoneButton game={own} returning={over} />
            {!off && <Duties />}
            <GameExtras props={props} />
            {off && (
              <Ways
                props={props}
                tabs={(["lineup", "roll", "after"] as const).filter(
                  (tab) => !slabs.includes(tab),
                )}
              />
            )}
          </>
        }
        menu={
          <>
            <RulebookLink game team={own.teamId} className={ACTION}>
              {inAction(<BookOpen aria-hidden />, RULEBOOK)}
            </RulebookLink>
            {own.cardUrl && (
              <a
                className={ACTION}
                href={own.cardUrl}
                target="_blank"
                rel="noreferrer"
              >
                {inAction(<MessageCircle aria-hidden />, "Open in Discord")}
              </a>
            )}
          </>
        }
        layers={
          <>
            <DutyTask duty={duty} onClose={() => setDuty(undefined)} />
            {layers}
          </>
        }
      >
        <Styles href={styles} />
        <div className="rally-day__save" data-head="ground">
          <GameNoticeFor props={props} />
        </div>
        <div className="rally-game" style={ON_ICE}>
          <Stack
            label={titleOf(own)}
            open={shown}
            onOpen={(id) => setOpen(id ?? "game")}
          >
            {parts.map((part) => (
              <Block key={part.id} {...part} />
            ))}
          </Stack>
        </div>
      </BenchPage>
    </DayProvider>
  );
}
