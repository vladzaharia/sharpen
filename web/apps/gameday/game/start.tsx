import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  DoorOpen,
  Hourglass,
  House,
  MapPin,
  Plane,
  Shirt,
  StickyNote,
  UserCheck,
  Users,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Actions,
  Climb,
  type Fact,
  Facts,
  Foot,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { NO_GOALIE, NO_REPLY } from "../../../../src/copy";
import { DetailsPlace } from "../../../shell/place";
import { calendarTime, untilWords } from "../../calendar/dates";
import { CalendarTime } from "../../calendar/row";
import { useRollRows } from "../attendance";
import { Queue, rollCallBy } from "../bench";
import { calendarLink } from "../calendar-search";
import {
  ACTION,
  DirectionsAction,
  inAction,
  jerseyWords,
  TabAction,
  useGameLink,
} from "../day/parts";
import { isPractice } from "../day/words";
import { rallyRoom, type ScreenProps } from "../frame";
import { EditGameSheet } from "../game-actions";
import { GameChanges } from "../game-changes";
import { rallyPlaceLink } from "../game-links";
import type { DayGame } from "../jobs";
import { betweenWays, type GameStep, stepAnchor } from "../steps";
import { Figures } from "./after";
import { announced, benchWords } from "./places";
import { RoomTask, roomWords } from "./room";
import type { Stand } from "./words";

function Counts({ props }: { props: ScreenProps }) {
  const { information } = props.game;
  const { ids, statusOf } = useRollRows(props);
  const here = ids.filter((id) => statusOf(id) === "here").length;
  if (!information) return null;
  return (
    <Figures
      items={[
        ...(here ? [{ label: "Here", value: here }] : []),
        { label: "In", value: information.seated.length },
        { label: "Maybe", value: information.maybe },
        { label: "Out", value: information.out },
        { label: "Waitlist", value: information.waitlist },
        { label: NO_REPLY, value: information.noReply },
      ]}
    />
  );
}

/** Who is in goal and how many skate, before anything else. */
function BenchLine({ props }: { props: ScreenProps }) {
  const { game } = props;
  const { goalie, skaters } = benchWords(game, announced(props));
  // A practice runs without a goalie.
  const said = goalie === NO_GOALIE && isPractice(game) ? null : goalie;
  return (
    <p className="rally-game__bench">
      {said && <strong>{said}</strong>} <span>{skaters}</span>
    </p>
  );
}

function PlaceFacts({
  props,
  stand,
}: {
  props: ScreenProps;
  stand: Stand["kind"];
}) {
  const { game, guild } = props;
  const { rollCall } = game;
  const played = stand === "played";
  const [asked, setAsked] = useState(false);
  const [adding, setAdding] = useState(false);
  const room = roomWords(game, rallyRoom(game, guild));
  const jersey = jerseyWords(game as unknown as DayGame);
  const items: Fact[] = [
    ...(game.rink
      ? [{ icon: MapPin, text: rallyPlaceLink(game.rink) ?? game.rink }]
      : stand === "ahead"
        ? [
            {
              icon: MapPin,
              text: (
                <button
                  type="button"
                  className="rally-game__fact"
                  aria-haspopup="dialog"
                  disabled={!props.online}
                  onClick={() => setAdding(true)}
                >
                  Add rink
                </button>
              ),
            },
          ]
        : []),
    {
      icon: Hourglass,
      // The cover of a played game has the score, so its start is said here.
      text: played
        ? calendarTime(game).local
        : untilWords(game.startsAt, game.endsAt, game.timeZone),
    },
    {
      icon: DoorOpen,
      text: room && (
        <button
          type="button"
          className="rally-game__fact"
          aria-haspopup="dialog"
          onClick={() => setAsked(true)}
        >
          {room}
        </button>
      ),
    },
    {
      icon: game.home ? House : Plane,
      text: !isPractice(game) && (game.home ? "Home" : "Away"),
    },
    { icon: Shirt, text: jersey && `${jersey} jersey` },
    {
      // Once played, the roll call has a block of its own.
      icon: UserCheck,
      text:
        (stand === "ahead" || stand === "on") &&
        Boolean(rollCall.at) &&
        rollCallBy(rollCall.by),
    },
    {
      // A lineup that exists, or anybody who is in, has a block of its own.
      icon: Users,
      text:
        !game.roster &&
        game.lineupEnabled !== false &&
        (played || (stand === "off" && !game.fallbackLineup?.length)) &&
        "No lineup",
    },
  ];
  return (
    <>
      <Facts items={items} />
      <CalendarTime
        startsAt={game.startsAt}
        endsAt={game.endsAt}
        timeZone={game.timeZone}
        visitorOnly
        className="rally-game__visitor"
      />
      {adding && (
        <EditGameSheet
          game={game}
          send={props.sendInOrder}
          onClose={() => setAdding(false)}
        />
      )}
      {asked && <RoomTask props={props} onClose={() => setAsked(false)} />}
    </>
  );
}

/** The way to the lineup says what is done there: its slab has the name. */
export const lineupWay = (game: ScreenProps["game"]) =>
  game.lineupEnabled === false
    ? "Replies"
    : game.roster
      ? "Edit lineup"
      : "Lineup";

const TABS: GameStep[] = ["lineup", "roll", "after"];
/** The page a Captain needs next, from how far the game has come. */
const NEXT = { ahead: "lineup", on: "roll", played: "after" } as const;

/** Who comes, where and when, and the way to the page that is due. */
export function StartBody({
  props,
  stand,
  restore,
  slabs,
}: {
  props: ScreenProps;
  stand: Stand;
  restore: ReactNode;
  /** The pages of the game that have a slab of their own under this. */
  slabs: GameStep[];
}) {
  const { game, guild } = props;
  const search = useSearch({ strict: false });
  const open = useGameLink(game);
  const main = stand.kind === "off" ? undefined : NEXT[stand.kind];
  const note = typeof game.note === "string" && game.note.trim();
  // A game that is off says so on its cover, once.
  const line = stand.kind === "played" ? stand.line : undefined;
  return (
    <div className="rally-game__start">
      <div className="rally-game__trouble">
        <Queue props={props} />
        <GameChanges props={props} />
      </div>
      <div className="rally-game__facts">
        {line && <Climb as="p">{line}</Climb>}
        {(stand.kind === "ahead" || stand.kind === "on") && (
          <>
            <BenchLine props={props} />
            <Counts props={props} />
          </>
        )}
        <PlaceFacts props={props} stand={stand.kind} />
        {note && (
          <p className="rally-game__note">
            <StickyNote aria-hidden />
            <span>{note}</span>
          </p>
        )}
      </div>
      <Foot className="rally-game__foot" onKeyDown={betweenWays}>
        {main ? (
          <Link
            className={buttonClass({ variant: "primary" })}
            data-way={main}
            {...(main !== "lineup" && stepAnchor(main))}
            {...open(main)}
          >
            {main === "roll"
              ? "Roll call"
              : main === "after"
                ? "Wrap-up"
                : lineupWay(game)}
          </Link>
        ) : (
          restore
        )}
        <Actions>
          {main ? (
            TABS.filter((tab) => tab !== main && !slabs.includes(tab)).map(
              (tab) => <TabAction key={tab} game={game} tab={tab} />,
            )
          ) : (
            <Link
              className={ACTION}
              {...calendarLink(search, guild, game.teamId)}
            >
              {inAction(<CalendarDays aria-hidden />, "Calendar")}
            </Link>
          )}
          {(stand.kind === "ahead" || stand.kind === "on") && (
            <DirectionsAction rink={game.rink} />
          )}
          <DetailsPlace />
        </Actions>
      </Foot>
    </div>
  );
}
