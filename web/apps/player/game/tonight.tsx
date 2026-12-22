import {
  AlarmClock,
  Clock3,
  DoorOpen,
  Ellipsis,
  MapPin,
  Shirt,
  SquarePen,
  UserRound,
  Users,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Button,
  Climb,
  ConfirmDialog,
  type Fact,
  Facts,
  Foot,
  Notice,
  WasNow,
} from "../../../../packages/ui/src";
import {
  dropOutOfWords,
  NO_GOALIE,
  RUNNING_LATE,
  runningLateWords,
} from "../../../../src/copy";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { usePageDetail } from "../../../use-page-search";
import { calendarTime } from "../../calendar/dates";
import { TripClash } from "../../device/phone";
import { AlertReply } from "../../device/reply";
import { dutySign } from "../duties";
import { GameAnswer } from "../game-answer";
import { Late, lateNow } from "../late";
import { DirectionsAction } from "../next/parts";
import { useNeedsSignal } from "../next/signal";
import { isPractice } from "../next/words";
import {
  clock,
  dutyWords,
  ordinal,
  previousTime,
  subSeat,
  useAnswerer,
  useWrite,
} from "../shared";
import { GuideLink } from "./details";
import { useNews } from "./news";
import { roomOf } from "./room";
import { useView } from "./view";
import { benchWords } from "./words";

/** The rink, the room and what to bring. What opens something is underlined. */
export function PlaceFacts({ who = true }: { who?: boolean }) {
  const view = useView();
  const { data, trip } = view;
  const { game } = data;
  const detail = usePageDetail("detail");
  const room = roomOf(data);
  const rink = data.rink || game.place;
  const jersey = data.jersey ?? game.jersey;
  const press = (words: string, sheet: string) => (
    <button
      type="button"
      className="stride-game-before__fact"
      aria-haspopup="dialog"
      onClick={() => detail.open(sheet)}
    >
      {words}
    </button>
  );
  const mayCount = view.team || game.guest?.state === "accepted";
  const bench = who && mayCount && benchWords(data.hero.counts);
  const items: Fact[] = [
    ...(rink
      ? [
          {
            icon: MapPin,
            text: rinkGuideFor(rink) ? (
              <GuideLink gameId={game.id} className="stride-game-before__fact">
                {rink}
              </GuideLink>
            ) : (
              rink
            ),
          },
        ]
      : []),
    ...(room
      ? [{ icon: DoorOpen, text: press(room.label || "Locker room", "room") }]
      : // The schedule's room, where nobody can report another one.
        !data.room && data.lockerRoom
        ? [{ icon: DoorOpen, text: data.lockerRoom }]
        : []),
    ...(trip
      ? [{ icon: Clock3, text: `Arrive ${clock(trip.arrive, game.timeZone)}` }]
      : []),
    ...(jersey
      ? [
          {
            icon: Shirt,
            text: `${jersey === "dark" ? "Dark" : "Light"} jersey`,
          },
        ]
      : []),
    ...(game.guest?.state === "accepted"
      ? [
          {
            icon: UserRound,
            text: `Subbing, ${game.spot ?? subSeat(game.guest).toLowerCase()}`,
          },
        ]
      : []),
    ...(bench ? [{ icon: Users, text: bench }] : []),
    ...(who
      ? game.duties.map((duty) => ({
          sign: dutySign(duty),
          text: press(dutyWords(duty), "details"),
        }))
      : []),
  ];
  return <Facts items={items} />;
}

/** The same game at my clock, when I am in another zone. */
function Away() {
  const { data } = useView();
  const { local, visitor } = calendarTime(data.game);
  if (!visitor) return null;
  return (
    <Climb>
      {visitor}
      <small>{local} at the rink</small>
    </Climb>
  );
}

export function TonightBody() {
  const view = useView();
  const { data, state, team, full } = view;
  const { game } = data;
  const answerer = useAnswerer(game);
  const { row } = answerer;
  const detail = usePageDetail("detail");
  const [late, setLate] = useState(false);
  const started = state === "started";
  const answer = row.mine?.status;
  const gap = team && !isPractice(game) ? data.whoIsIn.gap : null;
  const asks = team && !started;
  return (
    <div className="stride-game-before__tonight">
      {view.wrong}
      {gap && (
        <Notice tone="error">
          {NO_GOALIE} yet
          {gap.maybeName && `, maybe ${gap.maybeName}`}
        </Notice>
      )}
      {row.reconfirm && !started && (
        <Climb>
          The time moved{" "}
          <WasNow
            was={previousTime(row)}
            now={clock(row.startsAt, row.timeZone)}
          />
        </Climb>
      )}
      <Away />
      <div className="stride-game-before__tonight-in">
        <PlaceFacts />
        {row.waitlist && asks && (
          <div data-tour="player-waiting">
            <Climb>
              {ordinal(row.waitlist.place)} on the {row.waitlist.seat} waitlist
              <small>You’re still In</small>
            </Climb>
          </div>
        )}
        {asks && <Clash />}
        <TripClash gameId={game.id} startsAt={game.startsAt} />
      </div>
      {late ? (
        <Late answerer={answerer} close={() => setLate(false)} />
      ) : (
        <Foot className="stride-game-before__foot">
          {asks && (
            <>
              <AlertReply
                row={row}
                disabled={!!answerer.busy}
                respond={answerer.fromAlert}
              />
              <GameAnswer
                row={game}
                now={view.now}
                answerer={answerer}
                full={full}
              />
            </>
          )}
          <Actions>
            {asks && data.runningLate && answer === "in" ? (
              <Action
                data-tour="player-late"
                sign={<AlarmClock aria-hidden />}
                onClick={() => setLate(true)}
              >
                {lateNow(row)
                  ? runningLateWords(row.mine?.runningLate?.minutes)
                  : RUNNING_LATE}
              </Action>
            ) : (
              <DirectionsAction rink={data.rink} />
            )}
            {asks && answer && (
              <Action
                sign={<SquarePen aria-hidden />}
                aria-haspopup="dialog"
                onClick={() => detail.open("note")}
              >
                {row.mine?.note ? "Edit note" : "Add note"}
              </Action>
            )}
            {team && (
              <Action
                data-tour="player-game-replies"
                data-tour-control="button"
                sign={<Users aria-hidden />}
                aria-haspopup="dialog"
                onClick={() => detail.open("replies")}
              >
                Who’s in
              </Action>
            )}
            <DetailsAction />
          </Actions>
        </Foot>
      )}
    </div>
  );
}

/** The way to everything else. The dot says that a Captain wrote something. */
export function DetailsAction() {
  const detail = usePageDetail("detail");
  const news = useNews().unread.length;
  return (
    <Action
      className="stride-game-before__dot"
      data-news={news > 0 || undefined}
      sign={<Ellipsis aria-hidden />}
      aria-haspopup="dialog"
      aria-label={news ? "Details, new announcement" : undefined}
      onClick={() => detail.open("details")}
    >
      Details
    </Action>
  );
}

/** Another game of mine at the same time: out of it from here. */
function Clash() {
  const { data } = useView();
  const { clashWith: other, timeZone, state } = data.game;
  const { busy, write } = useWrite();
  const noSignal = useNeedsSignal("Your answer needs a signal");
  const [sure, setSure] = useState(false);
  if (!other || state !== "scheduled") return null;
  const leave = async (confirmed?: true) => {
    const said = await write("out-other", "answer", {
      gameId: other.id,
      status: "out",
      confirmed,
    });
    if (said.ok) said.notify(`Out of ${other.name}.`);
    else if (said.kind === "confirm") setSure(true);
  };
  return (
    <div className="stride-game-before__clash">
      <Climb>
        {other.name} too, {clock(other.startsAt, timeZone)}
      </Climb>
      <Button
        blocked={noSignal}
        disabled={busy !== null}
        onClick={() => void leave()}
      >
        {other.out}
      </Button>
      {sure && (
        <ConfirmDialog
          title={dropOutOfWords(other.name)}
          confirm="I’m out"
          cancel="Stay in"
          onClose={() => setSure(false)}
          onConfirm={() => {
            setSure(false);
            void leave(true);
          }}
        />
      )}
    </div>
  );
}
