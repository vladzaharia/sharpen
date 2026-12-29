import { Layers } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { Block, Button, Poster, Stack } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { arrange, openOf } from "../../../packages/ui/src/stack-state";
import { DRILLS } from "../../../src/copy";
import { trainingName } from "../../../src/shell/level";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { useRemembered } from "../../shell/memory";
import { useStage, useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import type { HomeProps } from "./hub";
import { drillBlock, MoreDrills } from "./hub/drill";
import css from "./hub/home.css?url";
import { Library } from "./hub/library";
import { gamesBlock, planBlock, sessionsBlock } from "./hub/rest";
import { ToolsFoot } from "./hub/tools";
import { HoneTouches } from "./hub/touches";
import { honeJobs } from "./jobs";
import { iceStyle } from "./lesson/ice";
import { useWide } from "./replay/use-wide";
import { useOrigin } from "./return";
import { choices } from "./training-choice";

/** Training: what every team has. */
export function Basic(props: HomeProps) {
  const { data, staff } = props;
  const selection = choices(data, staff);
  const [wish, setWish] = useRemembered<string | null | undefined>(
    "hone.open",
    undefined,
  );
  const [turn, setTurn] = useState(0);
  const [drills, setDrills] = useState(false);
  const wide = useWide();
  const root = useOrigin(props.origin);
  const block = {
    drill: () =>
      drillBlock({ ...props, selection, beside: wide }, turn, () =>
        setTurn((n) => n + 1),
      ),
    plan: () => planBlock(props),
    sessions: () => sessionsBlock(props, selection),
    games: () => gamesBlock(props),
  };
  const blocks = honeJobs({
    drill: !!selection.lead,
    plan: !!data.practice.plan?.drills.length,
    games: !!(data.next || data.last),
  }).flatMap((id) => {
    const built = block[id]();
    return built ? [{ id, block: <Block key={id} id={id} {...built} /> }] : [];
  });
  const open = openOf(
    blocks,
    wish === undefined ? (blocks[0]?.id ?? null) : wish,
  );
  const first = arrange(blocks, open)[0]?.block.props;
  const lies = first && (open === null || first.id === open);
  useTop(lies ? first.paint : "black", lies ? first.quiet : false);
  // Black ice has the long cut beside it lit, as on Next.
  const { setLit } = useStage();
  const shows = blocks.find(({ id }) => id === open)?.block.props;
  const lit = shows?.quiet
    ? JSON.stringify({ paint: shows.paint, quiet: true })
    : null;
  useLayoutEffect(() => {
    setLit(lit && JSON.parse(lit));
    return () => setLit(null);
  }, [lit, setLit]);
  const goalie = trainingPosition(data, staff) === "goalie";
  const title = trainingName("basic");
  const show = () => setDrills(true);

  return (
    <div
      ref={root}
      className="hone-home"
      style={iceStyle}
      data-goalie={goalie || undefined}
      tabIndex={-1}
    >
      <Styles href={css} />
      <h1 className="sr-only" data-spoken>
        {title}
      </h1>
      {blocks.length ? (
        <Stack label={title} open={open} onOpen={setWish}>
          {blocks.map((one) => one.block)}
        </Stack>
      ) : (
        <section {...paintProps("black")} className="hone-home__state">
          <Poster lines={["No drills", "yet"]} cap={0.115} as="p" />
          <Button variant="primary" size="big" onClick={show}>
            {DRILLS}
          </Button>
        </section>
      )}
      {!wide && <ToolsFoot onDrills={blocks.length ? show : undefined} />}
      <HoneTouches
        {...props}
        more={
          wide && (
            <MoreDrills
              selection={selection}
              turn={turn}
              go={props.go}
              across={1}
            />
          )
        }
        tools={
          wide &&
          blocks.length > 0 && (
            <Button wide onClick={show}>
              <Layers aria-hidden /> {DRILLS}
            </Button>
          )
        }
      />
      {drills && <Library {...props} onClose={() => setDrills(false)} />}
    </div>
  );
}
