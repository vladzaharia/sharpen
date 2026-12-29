import { Dumbbell } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Group, Poster } from "../../../../packages/ui/src";
import { EVERY_STEP_DONE, SKILL_PLAN } from "../../../../src/copy";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import type { Stream } from "../../../../src/team/coaching/rivers";
import { exercise } from "../../../../src/training/away/session";
import { plural } from "../../../team/format";
import { DrillPreview } from "../drill-band";
import { DrillStill } from "../film";
import type { HomeProps } from "../hub";
import { StepActs, StepMain, StepWords, useStep } from "../learn/step";
import type { SkillRow } from "../library-words";
import { PlusMark } from "../mark";
import { Rail } from "../one/marks";
import { Row, Rows } from "../one/row";
import { Start } from "../one/start";
import type { Skate } from "../practice/session";
import { broken } from "../replay/answer";
import type { Steps } from "../river/moves";
import { useOpenStreams } from "../river/open";

/** What the skill plan asks of the page: only a player with Hone+ has one. */
export type Player = Pick<HomeProps, "data" | "go" | "send" | "busy">;

/** The step the player is on, ahead of the streams it belongs to. */
export function StepLead({
  player,
  start,
  children,
}: {
  player: Player;
  start: (skate: Skate) => void;
  /** The page's head, around what leads. */
  children: (lead: ReactNode, streams: ReactNode) => ReactNode;
}) {
  const { go, busy } = player;
  const role = trainingPosition(player.data, false);
  const at = useStep(player, role);
  const { steps, kept, finish, leave, id, card } = at;
  const stream = steps.find(id)?.stream;
  const away = card && exercise(card.exercise.id);
  return children(
    <div className="hone-library__first">
      {card && id && stream ? (
        <>
          <Track stream={stream} id={id} />
          <div key={card.x.idKey} className="hone-library__clip">
            <DrillPreview drill={card.x} />
          </div>
          <StepWords card={card} cap={0.2} line="" />
          {kept ? (
            <StepActs
              card={card}
              steps={steps}
              kept={kept}
              onward={leave}
              go={go}
              busy={busy}
            />
          ) : (
            <Start
              drill={card.x}
              disabled={busy}
              onStart={() =>
                start({
                  people: card.x.selectedCount,
                  goalie: card.x.selectedGoalie,
                  drills: [card.drill.i],
                  participants: [],
                })
              }
            >
              {away && (
                <Button
                  wide
                  disabled={busy}
                  onClick={() => go("away", away.id)}
                >
                  <Dumbbell aria-hidden />
                  {away.title}
                </Button>
              )}
              <StepMain
                steps={steps}
                id={id}
                busy={busy}
                finish={finish}
                second
              />
            </Start>
          )}
        </>
      ) : (
        <Poster as="p" lines={broken(EVERY_STEP_DONE)} cap={0.2} />
      )}
    </div>,
    <Streams steps={steps} role={role} go={go} />,
  );
}

/** How far the stream is: what is done stands first, whatever its order was. */
function Track({ stream, id }: { stream: Stream; id: string }) {
  const rank = ({ step, state }: Stream["steps"][number]) =>
    step.id === id ? 1 : state === "done" ? 0 : 2;
  const rows = [...stream.steps].sort((a, b) => rank(a) - rank(b));
  return (
    <Rail
      name={stream.name}
      at={rows.findIndex(({ step }) => step.id === id)}
      steps={rows.map(({ step, state }) => ({
        id: step.id,
        name: step.name,
        done: state === "done",
      }))}
    />
  );
}

/** Every stream with the step that comes next in it. */
function Streams({
  steps,
  role,
  go,
}: Pick<Player, "go"> & { steps: Steps; role: string }) {
  const [, setOpen] = useOpenStreams(role);
  const here = (stream: Stream) =>
    stream.steps.find((row) => row.step.id === steps.current)?.step;
  const mine = (stream: Stream) => Number(!!here(stream));
  return (
    <Group
      className="hone-library__streams"
      name={
        <>
          <PlusMark label="Hone+" /> {SKILL_PLAN}
        </>
      }
    >
      <Rows label={SKILL_PLAN}>
        {[...steps.streams]
          .sort((a, b) => mine(b) - mine(a))
          .map((stream) => {
            const step = here(stream) ?? stream.next;
            const card = steps.card((step ?? stream.steps[0]?.step)?.id);
            return (
              <Row
                key={stream.id}
                item={`stream-${stream.id}`}
                back={`stream-${stream.id}`}
                still={card && <DrillStill drill={card.x} />}
                name={stream.name}
                fact={step?.name}
                end={`${stream.done} of ${stream.steps.length}`}
                onOpen={() => {
                  setOpen([stream.id]);
                  go("development");
                }}
              />
            );
          })}
      </Rows>
    </Group>
  );
}

/** The skills in the rows every list of Hone+ has. */
export function SkillList({
  rows,
  skated,
  openSkill,
}: {
  rows: SkillRow[];
  skated: (row: SkillRow) => number;
  openSkill: (id: string) => void;
}) {
  return (
    <Rows label="Skills">
      {rows.map((row) => (
        <Row
          key={row.id}
          item={`skill-${row.id}`}
          back={`skill-${row.id}`}
          still={row.drills[0] && <DrillStill drill={row.drills[0].x} />}
          name={row.title}
          fact={
            skated(row)
              ? `${skated(row)} of ${plural(row.drills.length, "drill")}`
              : plural(row.drills.length, "drill")
          }
          onOpen={() => openSkill(row.id)}
        />
      ))}
    </Rows>
  );
}
