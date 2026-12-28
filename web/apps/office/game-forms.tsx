import { useEffect, useRef, useState } from "react";
import {
  Button,
  Form,
  type Score,
  ScoreEntry,
  Segmented,
  toast,
} from "../../../packages/ui/src";
import { RESULT_ENDED_IN, RESULT_SAVE, RESULT_SAVED } from "../../../src/copy";
import { dayLabel } from "../../team/format";
import {
  AddGameForm,
  type EditableGame,
  EditGameForm,
  refusalOf,
  type ScheduleError,
} from "../../team/game-form";
import { ENDED, resultProblem } from "../../team/result-form";
import { useScheduleWrite } from "../../team/schedule";
import { useWorkspace } from "../../workspace";
import { sides } from "./game-face";
import { crestOf, type GamesView, type OpenGame } from "./games-list";
import { OfficePane } from "./parts/office-pane";
import { tellsLine } from "./told";

export function AddGame({
  data,
  initialTeam,
  onClose,
}: {
  data: GamesView;
  initialTeam: string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data.csrf, "team-games");
  const [touched, setTouched] = useState(false);
  return (
    <OfficePane
      title="Add game"
      fact={data.teams.length === 1 ? data.teams[0]?.name : undefined}
      busy={write.isPending}
      unsaved={touched}
      onClose={onClose}
      className="office-game office-games__form"
      error={write.error}
      refusal={refusalOf(write.error as ScheduleError, true)}
      footer={
        <Button
          type="submit"
          form="add-game"
          variant="primary"
          working={write.isPending}
        >
          Add game
        </Button>
      }
    >
      <div
        onChange={() => setTouched(true)}
        onClickCapture={(event) => {
          if (
            (event.target as Element).closest("[aria-pressed], [role=option]")
          )
            setTouched(true);
        }}
      >
        <AddGameForm
          id="add-game"
          teams={data.teams.map((item) => ({
            id: item.id,
            name: item.name,
            color: item.label_color,
            logo: crestOf(item, item.name).logoUrl,
          }))}
          chooseTeam={data.teams.length > 1}
          initialTeam={initialTeam}
          timeZone={data.timeZone}
          error={write.error as ScheduleError}
          pending={write.isPending}
          onSubmit={(fields) =>
            write.mutate(
              { action: "game-add", ...fields },
              {
                onSuccess: () => {
                  toast("Game added.");
                  onClose();
                },
              },
            )
          }
        />
      </div>
    </OfficePane>
  );
}

const editable = (data: OpenGame): EditableGame => ({
  kind: data.kind,
  source: data.source,
  date: data.local_date,
  time: data.local_time,
  rink: data.rink,
  lockerRoom: data.locker_room ?? "",
  opponent: data.opponent,
  opponentIsTeam: Boolean(data.opponent_team_id),
  minutes: Math.round((data.ends_at - data.starts_at) / 60),
  dressMinutes: data.dress_minutes ?? null,
});

/** Why a game can no longer be edited, when that is so. */
export function closedReason(
  data: Pick<OpenGame, "status" | "kind" | "seasonDeleted">,
) {
  const what = data.kind === "practice" ? "practice" : "game";
  if (data.seasonDeleted) return "This season was removed.";
  if (data.status === "cancelled" || data.status === "postponed")
    return `This ${what} was ${data.status}.`;
  if (data.status === "final" || data.status === "forfeit")
    return "The result is in.";
}

export function EditGame({
  data,
  reread,
  onClose,
}: {
  data: OpenGame;
  /** The game as it is saved now. */
  reread: () => Promise<OpenGame | undefined>;
  onClose: () => void;
}) {
  const [stale, setStale] = useState(false);
  const [touched, setTouched] = useState(false);
  const [moved, setMoved] = useState(false);
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data.csrf, "team-game");
  const practice = data.kind === "practice";
  const closed = closedReason(data);
  return (
    <OfficePane
      title={practice ? "Edit practice" : `Edit ${sides(data).them.name}`}
      fact={dayLabel(
        data.starts_at,
        Date.now() / 1000,
        data.timeZone,
      ).replaceAll(" ", "\u00a0")}
      busy={write.isPending}
      unsaved={touched}
      onClose={onClose}
      className="office-game office-games__form"
      // A closed game says why once, over Save.
      error={write.error}
      refusal={closed ? undefined : refusalOf(write.error as ScheduleError)}
      footer={
        <>
          {closed ? (
            <p className="office-tells" role="status">
              {closed}
            </p>
          ) : (
            data.told && (
              <p className="office-tells">{tellsLine(data.told, moved)}</p>
            )
          )}
          {/* A game found closed on opening has nothing to save. */}
          {(!closed || touched) && (
            <Button
              type="submit"
              form="edit-game"
              variant="primary"
              working={write.isPending}
              disabled={stale || Boolean(closed)}
            >
              Save
            </Button>
          )}
        </>
      }
    >
      <div
        onChange={() => setTouched(true)}
        onClickCapture={(event) => {
          if (
            (event.target as Element).closest("[aria-pressed], [role=option]")
          )
            setTouched(true);
        }}
      >
        <EditGameForm
          id="edit-game"
          onMoved={setMoved}
          game={editable(data)}
          compare={{
            name: practice ? "Practice" : sides(data).them.name,
            reread: async () => {
              const fresh = await reread();
              return fresh && editable(fresh);
            },
            onStale: setStale,
          }}
          timeZone={data.timeZone}
          // A closed game says why once, over Save.
          error={closed ? null : (write.error as ScheduleError)}
          pending={write.isPending}
          onSubmit={(fields) => {
            if (!fields) return onClose();
            write.mutate(
              { action: "game-edit", id: data.id, ...fields },
              {
                onSuccess: () => {
                  toast(practice ? "Practice saved." : "Game saved.");
                  onClose();
                },
              },
            );
          }}
        />
      </div>
    </OfficePane>
  );
}

const NO_PAINT = "#33465f";

/** Only when this manager has a current result grant for the game. */
export function ScorePane({
  data,
  onClose,
}: {
  data: OpenGame;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const write = useScheduleWrite(guild, data.csrf, "team-game");
  const [saved] = useState<{ score: Score | null; ended: string }>(() => ({
    score:
      data.goals_for === null || data.goals_against === null
        ? null
        : { home: data.goals_for, away: data.goals_against },
    ended: data.decided_in ?? "REG",
  }));
  const [score, setScore] = useState(saved.score);
  const [ended, setEnded] = useState(saved.ended);
  const [invalid, setInvalid] = useState<string>();
  const [bad, setBad] = useState<"goalsFor" | "goalsAgainst">();
  const change = () => {
    setInvalid(undefined);
    setBad(undefined);
    if (write.error) write.reset();
  };
  const { us, them } = sides(data);
  // The server names the number it refused: that field takes the focus.
  const refused = bad ?? (write.error as ScheduleError | null)?.field;
  const wrong =
    refused === "goalsFor"
      ? "home"
      : refused === "goalsAgainst"
        ? "away"
        : undefined;
  const board = useRef<HTMLElement>(null);
  useEffect(() => {
    if (wrong)
      board.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus();
  }, [wrong]);
  const side = (team: typeof us | typeof them) => ({
    ...team,
    paint: { team: team.colour ?? NO_PAINT, second: "#ffffff" },
  });
  return (
    <OfficePane
      title={them.name}
      fact={dayLabel(
        data.starts_at,
        Date.now() / 1000,
        data.timeZone,
      ).replaceAll(" ", "\u00a0")}
      busy={write.isPending}
      unsaved={score !== saved.score || ended !== saved.ended}
      onClose={onClose}
      className="office-game"
      error={write.error}
      refusal={invalid ?? write.error?.message}
      footer={
        <Button
          type="submit"
          form="enter-result"
          variant="primary"
          working={write.isPending}
        >
          {RESULT_SAVE}
        </Button>
      }
    >
      <Form
        id="enter-result"
        aria-busy={write.isPending}
        inert={write.isPending}
        className="office-game__form"
        onSubmit={(event) => {
          event.preventDefault();
          write.reset();
          if (!score) return setInvalid("Add the score first.");
          const next = {
            goalsFor: String(score.home),
            goalsAgainst: String(score.away),
            decidedIn: ended,
          };
          const wrong = resultProblem(next);
          if (wrong) {
            setBad(wrong.field);
            return setInvalid(wrong.message);
          }
          write.mutate(
            { action: "result-enter", id: data.id, ...next },
            {
              onSuccess: () => {
                toast(RESULT_SAVED);
                onClose();
              },
            },
          );
        }}
      >
        <ScoreEntry
          home={side(us)}
          away={side(them)}
          value={score}
          readOnly={write.isPending}
          invalid={wrong}
          ref={board}
          onChange={(next) => {
            change();
            setScore(next);
          }}
        />
        <Segmented
          label={RESULT_ENDED_IN}
          value={ended}
          disabled={write.isPending}
          options={ENDED.map(([value, label]) => ({ value, label }))}
          onValueChange={(next) => {
            change();
            setEnded(next);
          }}
        />
      </Form>
    </OfficePane>
  );
}
