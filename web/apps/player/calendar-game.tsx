import { ChevronRight } from "lucide-react";
import {
  matchupName,
  OPPONENT_FALLBACK,
  runningLateWords,
} from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import { HERO_FROM_HOUR } from "../../../src/player/timing";
import { gameMatchup } from "../../brand";
import { GuideLabel } from "../../rinks/report";
import { calendarRoom } from "../../rinks/room";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { GameOverview } from "../calendar/game-overview";
import { CalendarRow } from "../calendar/row";
import { TrainingLink } from "../calendar/training";
import { CalendarTrip } from "../device/calendar-trip";
import { PlayerCoach } from "../hone/entry";
import { type PlayerGameRow, playerKey } from "./api";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import {
  ANSWER_WORDS,
  ClashLine,
  dateShort,
  GameStatusBadge,
  GuestGame,
  LateControl,
  opponentTeam,
  ownTeam,
  previousTime,
  ReplyButton,
  ReplyChoices,
  useAnswerer,
  WaitlistLine,
} from "./shared";

export const gameMarker = (row: PlayerGameRow) =>
  row.kind === "practice" ? null : opponentTeam(row);

function CalendarGameReply({
  row,
  now,
  csrf,
  origin,
}: {
  row: PlayerGameRow;
  now: number;
  csrf: string;
  origin: "schedule" | "home";
}) {
  const reply = usePageDetail("replyGame");
  const { close } = reply;
  const { guild } = useWorkspace();
  const scheduled = row.state === "scheduled" && row.startsAt > now;
  const active =
    (row.state === "scheduled" || row.state === "started") && now < row.endsAt;
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const { value, busy, answer, stillIn, runningLate, onTime, dialog } =
    useAnswerer(row, "toast", close);
  const local = gameDateTime(now, row.timeZone);
  const day = gameDateTime(row.startsAt, row.timeZone).toPlainDate();
  const lateOpen =
    !row.reconfirm &&
    value === "in" &&
    local.toPlainDate().equals(day) &&
    local.hour >= HERO_FROM_HOUR;
  const late = lateOpen && row.mine?.runningLate;
  const status = row.reconfirm
    ? "Confirm"
    : late
      ? runningLateWords(late.minutes).replace(" minutes", " min")
      : value
        ? ANSWER_WORDS[value]
        : "Reply";
  const subject = matchupName(row.teamName, row);
  const date = dateShort(row.startsAt, row.timeZone);
  return (
    <>
      <ReplyButton
        text={scheduled ? status : "Details"}
        late={!!late}
        label={`${subject}, ${date}`}
        open={() => reply.open(row.id)}
      />
      {reply.value === row.id && (
        <GameOverview
          kind={row.kind}
          matchup={gameMatchup({
            team: ownTeam(row),
            opponent: gameMarker(row),
            home: row.home,
            status: row.state,
            result: row.result,
          })}
          clock={{
            startsAt: row.startsAt,
            endsAt: row.endsAt,
            timeZone: row.timeZone,
          }}
          now={now}
          jersey={row.jersey}
          rink={row.rink}
          place={row.place}
          busy={busy !== null}
          close={close}
          context={{
            guild,
            gameId: row.id,
            team: row.teamName,
            csrf,
            room: calendarRoom(row.room, active),
            scheduleRoom: active ? null : undefined,
            refresh: [playerKey(guild)],
          }}
          guide={
            <GameDetailsLink
              gameId={row.id}
              origin={origin}
              venue
              className="button button--secondary"
            >
              <GuideLabel />
            </GameDetailsLink>
          }
          footer={
            scheduled && (
              <ReplyChoices
                value={value}
                busy={busy !== null}
                reconfirm={row.reconfirm}
                answer={(status) =>
                  void (row.reconfirm && value === status && status !== "out"
                    ? stillIn()
                    : answer(status))
                }
              />
            )
          }
        >
          {scheduled && (
            <CalendarTrip
              gameId={row.id}
              startsAt={row.startsAt}
              endsAt={row.endsAt}
            />
          )}
          {row.reconfirm && scheduled && (
            <span>
              <GameStatusBadge row={row} />
            </span>
          )}
          {active && <WaitlistLine row={row} />}
          {scheduled && <ClashLine row={row} />}
          {scheduled && lateOpen && (
            <LateControl
              row={row}
              busy={busy !== null}
              runningLate={runningLate}
              onTime={onTime}
            />
          )}
          <div className="calendar-options">
            <GameDetailsLink
              className="calendar-next"
              gameId={row.id}
              origin={origin}
            >
              <span>
                {row.kind === "practice" ? "Practice details" : "Game details"}
                {row.spot && <small>{row.spot}</small>}
              </span>
              <ChevronRight size={17} aria-hidden />
            </GameDetailsLink>
            {!cancelled && <PlayerCoach row={row} ended={now >= row.endsAt} />}
            {!cancelled && row.kind === "practice" && (
              <TrainingLink teamId={row.teamId} ended={!active} />
            )}
          </div>
          {dialog}
        </GameOverview>
      )}
    </>
  );
}

export function CalendarGame({
  row,
  now,
  csrf,
  origin = "schedule",
}: {
  row: PlayerGameRow;
  now: number;
  csrf: string;
  origin?: "home" | "schedule";
}) {
  const practice = row.kind === "practice";
  const scheduled = row.state === "scheduled" && row.startsAt > now;
  const available = scheduled || (row.state === "started" && now < row.endsAt);
  const place =
    row.room?.source === "team" && now >= row.endsAt ? row.rink : row.place;
  return (
    <CalendarRow
      startsAt={row.startsAt}
      endsAt={row.endsAt}
      timeZone={row.timeZone}
      title={practice ? "Practice" : row.opponent.trim() || OPPONENT_FALLBACK}
      team={row.teamName}
      marker={gameMarker(row)}
      place={place}
      placeAction={gamePlaceLink(row, origin, place)}
      now={now}
      link={(contents) => (
        <GameDetailsLink gameId={row.id} origin={origin}>
          {contents}
        </GameDetailsLink>
      )}
      action={
        !row.guest && (
          <CalendarGameReply row={row} now={now} csrf={csrf} origin={origin} />
        )
      }
    >
      {row.previousStartsAt && <s>{previousTime(row)}</s>}
      {row.state === "final" && row.result?.score && (
        <strong>{row.result.score}</strong>
      )}
      <GameStatusBadge row={row} />
      {available && row.guest ? <GuestGame row={row} /> : null}
      {!row.guest && <WaitlistLine row={row} />}
      {scheduled && row.clash && <ClashLine row={row} />}
    </CalendarRow>
  );
}
