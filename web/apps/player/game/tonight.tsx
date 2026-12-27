import { AlarmClock, List, SquarePen, Users } from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Button,
  Climb,
  type Fact,
  Facts,
  Foot,
  Notice,
  WasNow,
} from "../../../../packages/ui/src";
import { RUNNING_LATE } from "../../../../src/copy";
import { roomName } from "../../../../src/core/rink-words";
import { dutySign } from "../../../duty-sign";
import { sideOfRink } from "../../../rinks/browse";
import { placeWords } from "../../../rinks/short";
import { SideLink } from "../../../shell/area";
import { usePageDetail } from "../../../use-page-search";
import { untilWords } from "../../calendar/dates";
import { TripClash } from "../../device/phone";
import { AlertReply, useAlerted } from "../../device/reply";
import { useDropOut } from "../drop-out";
import { GameAnswer } from "../game-answer";
import { Late, LateSign, lateSign, useReturnFocus } from "../late";
import { Away, DirectionsAction, gameFacts } from "../next/parts";
import { isPractice, leaveWords, there } from "../next/words";
import {
  clock,
  dutyWords,
  ordinal,
  previousTime,
  subSeat,
  useAnswerer,
  useLeaveGame,
  waitlistPromise,
} from "../shared";
import { SubSeatAnswer } from "../sub-answer";
import { useNews } from "./news";
import { roomOf } from "./room";
import { useView } from "./view";
import { benchWords, goalieWords } from "./who-words";

/** The rink, the room and what to bring. What opens something is underlined. Of a night
 * that is off only the rink is left. */
export function PlaceFacts({
  who = true,
  rinkOnly = false,
}: {
  who?: boolean;
  rinkOnly?: boolean;
}) {
  const view = useView();
  const { data, trip, now } = view;
  const { game } = data;
  const detail = usePageDetail("detail");
  const room = roomOf(data);
  const raw = data.rink || game.place;
  const rink = raw && placeWords(raw);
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
  const guide = sideOfRink(raw);
  // How long the ice is ours says nothing of a night that is over, or off.
  const past = !["scheduled", "started"].includes(view.state);
  const where =
    rink &&
    (guide ? (
      <SideLink side={guide} className="stride-game-before__fact">
        {rink}
      </SideLink>
    ) : (
      rink
    ));
  if (rinkOnly) return <Facts items={gameFacts({ rink: where })} />;
  const items: Fact[] = [
    ...gameFacts({
      rink: where,
      until: past
        ? undefined
        : untilWords(game.startsAt, game.endsAt, game.timeZone),
      room: room
        ? press(roomName(room.label ?? "") || "Locker room", "room")
        : // The schedule's room, where nobody can report another one.
          !data.room && data.lockerRoom && roomName(data.lockerRoom),
      leave:
        trip && now < game.startsAt && !there(game, trip.arrive, now)
          ? `${leaveWords(trip.leave, now, game.timeZone)}, ${clock(trip.leave, game.timeZone)}`
          : undefined,
      arrive:
        trip && !there(game, trip.arrive, now)
          ? `Arrive ${clock(trip.arrive, game.timeZone)}`
          : undefined,
      jersey,
      seat:
        game.guest?.state === "accepted"
          ? `Subbing, ${game.spot ?? subSeat(game.guest).toLowerCase()}`
          : undefined,
    }),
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

export function TonightBody() {
  const view = useView();
  const { data, state, team, full } = view;
  const { game } = data;
  const answerer = useAnswerer(game);
  const { row } = answerer;
  const detail = usePageDetail("detail");
  const [late, setLate] = useState(false);
  const back = useReturnFocus();
  // A tapped reminder asks by itself: one set of answers at a time.
  const alerted = useAlerted();
  const started = state === "started";
  const left = useLeaveGame(game.id);
  // A sub's yes can be taken back until the game starts.
  const seat =
    state === "scheduled" && game.guest?.state === "accepted"
      ? game.guest
      : null;
  // The saved answer, which the game itself learns with the next read.
  const answer = answerer.value;
  const gap = team && !isPractice(game) ? data.whoIsIn.gap : null;
  const asks = team && !started;
  // It keeps its place whatever I answer, so nothing moves when I do.
  const lateTonight = asks && !!answer && data.hero.stage === "day";
  const canBeLate = data.runningLate && answer === "in";
  const answers = (
    <GameAnswer row={game} now={view.now} answerer={answerer} full={full} />
  );
  return (
    <div className="stride-game-before__tonight">
      {view.wrong}
      {gap && <Notice tone="error">{goalieWords(gap.maybeName)}</Notice>}
      {row.reconfirm && !started && (
        <Climb>
          The time moved{" "}
          <WasNow
            was={previousTime(row)}
            now={clock(row.startsAt, row.timeZone)}
          />
        </Climb>
      )}
      <Away game={data.game} />
      <div className="stride-game-before__tonight-in">
        <PlaceFacts />
        {row.waitlist && asks && (
          <div data-tour="player-waiting">
            <Climb>
              {ordinal(row.waitlist.place)} on the {row.waitlist.seat} waitlist
              <small>{waitlistPromise(row.waitlist)}</small>
            </Climb>
          </div>
        )}
        {asks && <Clash />}
        <TripClash gameId={game.id} startsAt={game.startsAt} />
      </div>
      {late ? (
        <Late
          className="stride-game-before__foot"
          answerer={answerer}
          close={() => {
            back.want();
            setLate(false);
          }}
        />
      ) : (
        <Foot
          className="stride-game-before__foot"
          data-late={lateTonight || undefined}
        >
          {asks && (
            <>
              <AlertReply
                row={row}
                disabled={!!answerer.busy}
                respond={answerer.fromAlert}
                answers={answers}
              />
              {!alerted && answers}
            </>
          )}
          {seat && (
            <SubSeatAnswer seat={seat} game={game} now={view.now} left={left} />
          )}
          <Actions>
            {lateTonight && (
              <Action
                data-tour={canBeLate ? "player-late" : undefined}
                disabled={!canBeLate}
                ref={back.opener}
                sign={<AlarmClock aria-hidden />}
                onClick={() => setLate(true)}
              >
                <LateSign
                  words={answer === "in" ? lateSign(row) : RUNNING_LATE}
                />
              </Action>
            )}
            <DirectionsAction rink={data.rink} />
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
      sign={<List aria-hidden />}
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
  const { busy, noSignal, leave, dialog } = useDropOut();
  if (!other || state !== "scheduled") return null;
  return (
    <div className="stride-game-before__clash">
      <Climb>
        {other.name} too, {clock(other.startsAt, timeZone)}
      </Climb>
      <Button
        blocked={noSignal}
        disabled={busy}
        onClick={() => void leave(other)}
      >
        {other.out}
      </Button>
      {dialog}
    </div>
  );
}
