import { useState } from "react";
import {
  matchupName,
  OPPONENT_FALLBACK,
  runningLateWords,
} from "../../../src/copy";
import { gameDateTime } from "../../../src/core/game-clock";
import { HERO_FROM_HOUR } from "../../../src/player/timing";
import { Sheet } from "../../ui";
import { CalendarRow, CalendarTime } from "../calendar/row";
import type { PlayerGameRow } from "./api";
import { GameDetailsLink } from "./game-link";
import {
  ANSWER_WORDS,
  ClashLine,
  dateShort,
  GameStatusBadge,
  GuestGame,
  LateControl,
  opponentTeam,
  previousTime,
  ReplyButton,
  ReplyChoices,
  useAnswerer,
  WaitlistLine,
} from "./shared";

export const gameMarker = (row: PlayerGameRow) =>
  row.kind === "practice" ? null : opponentTeam(row);

function CalendarGameReply({ row, now }: { row: PlayerGameRow; now: number }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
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
        text={status}
        late={!!late}
        label={`${subject}, ${date}`}
        open={() => setOpen(true)}
      />
      {open && (
        <Sheet title={subject} busy={busy !== null} onClose={close}>
          <div>
            <strong>{date}</strong>
            <CalendarTime
              startsAt={row.startsAt}
              endsAt={row.endsAt}
              timeZone={row.timeZone}
            />
            {row.place && <p>{row.place}</p>}
          </div>
          {row.reconfirm && (
            <span>
              <GameStatusBadge row={row} />
            </span>
          )}
          <WaitlistLine row={row} />
          <ClashLine row={row} />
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
          {lateOpen && (
            <LateControl
              row={row}
              busy={busy !== null}
              runningLate={runningLate}
              onTime={onTime}
            />
          )}
          {dialog}
        </Sheet>
      )}
    </>
  );
}

export function CalendarGame({
  row,
  now,
  origin = "schedule",
}: {
  row: PlayerGameRow;
  now: number;
  origin?: "home" | "schedule";
}) {
  const practice = row.kind === "practice";
  const scheduled = row.state === "scheduled" && row.startsAt > now;
  const available = scheduled || row.state === "started";
  return (
    <CalendarRow
      startsAt={row.startsAt}
      endsAt={row.endsAt}
      timeZone={row.timeZone}
      title={practice ? "Practice" : row.opponent.trim() || OPPONENT_FALLBACK}
      team={row.teamName}
      marker={gameMarker(row)}
      place={row.place}
      now={now}
      link={(contents) => (
        <GameDetailsLink gameId={row.id} origin={origin}>
          {contents}
        </GameDetailsLink>
      )}
      action={
        scheduled && !row.guest && <CalendarGameReply row={row} now={now} />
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
