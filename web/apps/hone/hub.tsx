import { useLayoutEffect, useMemo, useState } from "react";
import { Button, Poster, Stack } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { arrange, openOf } from "../../../packages/ui/src/stack-state";
import { DRILLS } from "../../../src/copy";
import { trainingName } from "../../../src/shell/level";
import type { LearningJump } from "../../../src/team/coaching/learning-types";
import type { PracticeChange } from "../../../src/team/coaching/practice-api";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { useRemembered } from "../../shell/memory";
import { useStage, useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import type { HubData, Screen, Visit } from "./data";
import { useFilm } from "./film";
import { FilmStyles } from "./film/styles";
import { latestClips, type Shown } from "./hub/clips";
import { FilmPlace } from "./hub/doors";
import { MoreDrills } from "./hub/drill";
import css from "./hub/home.css?url";
import { Library } from "./hub/library";
import { Overview } from "./hub/overview";
import { type Room, ToolsBeside, ToolsFoot } from "./hub/tools";
import { FilmTouches, HoneTouches } from "./hub/touches";
import { basicBlock } from "./hub-basic";
import { plusBlock } from "./hub-plus";
import { firstOpen, honeJobs } from "./jobs";
import { iceStyle } from "./lesson/ice";
import { useWide } from "./replay/use-wide";
import { type Origin, useOrigin } from "./return";
import type { FilmExample } from "./review/model";
import { choices } from "./training-choice";

export type HomeProps = {
  data: HubData;
  staff: boolean;
  go: (page: Screen, detail?: string, player?: string) => void;
  examples: (example: FilmExample) => void;
  jump?: (jump: LearningJump, study?: string) => void;
  visit?: (target: Visit) => void;
  send: (
    change: PracticeChange,
    id?: string,
    says?: {
      wait?: boolean;
      when?: (practice: HubData["practice"]) => boolean;
    },
  ) => Promise<boolean>;
  busy: boolean;
  origin?: Origin;
  /** The team's own color. */
  color?: string;
};

export function Hub(props: HomeProps) {
  const plus = !!props.data.plus && !!props.data.hone;
  return plus ? <Overview {...props} /> : <Basic {...props} />;
}

function Basic(props: HomeProps) {
  const { data, staff } = props;
  const plus = !!data.plus && !!data.hone;
  const selection = choices(data, staff);
  const film = useMemo(
    () => (plus ? latestClips(data, staff) : undefined),
    [plus, data, staff],
  );
  const [wish, setWish] = useRemembered<string | null | undefined>(
    "hone.open",
    undefined,
  );
  const [shown, setShown] = useState<Shown>({ index: 0, side: "film" });
  const clip = film?.list[Math.min(shown.index, film.list.length - 1)];
  // The film and the ice beside it are at the same second.
  const head = useFilm(
    {
      id: film?.game.id ?? "",
      start: clip?.start ?? 0,
      end: clip?.end ?? 0,
    },
    clip?.decision,
  );
  const [turn, setTurn] = useState(0);
  const [room, setRoom] = useState<Room>();
  const wide = useWide();
  const root = useOrigin(props.origin);
  const { strength, plan } = data.practice;

  const turning = {
    selection,
    turn,
    onTurn: () => setTurn((n) => n + 1),
    beside: wide,
  };
  const blocks = honeJobs({
    plus,
    staff,
    clips: !!film,
    step: true,
    drill: !!selection.lead,
    next: !!data.next,
    plan: !!plan?.drills.length,
    scrimmages: !!data.scrimmages?.sessions.length,
    games: !!(data.next || data.last),
    workout:
      !!strength &&
      (!!strength.active || !!strength.plan?.length || !!strength.log.length),
  }).flatMap(({ id }) => {
    const block =
      plusBlock(id, props, film, head, shown, setShown) ??
      basicBlock(id, props, turning);
    return block ? [{ id, block }] : [];
  });
  const open = openOf(
    blocks,
    wish === undefined ? firstOpen(blocks, plus && !!strength?.active) : wish,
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
  const title = trainingName(plus ? "plus" : "basic");

  const tools = { data, staff, go: props.go, plus, open: setRoom };
  const beside = wide && <ToolsBeside {...tools} drills={blocks.length > 0} />;

  const more = wide && (
    <MoreDrills selection={selection} turn={turn} go={props.go} across={1} />
  );

  return (
    <div
      ref={root}
      className="hone-home"
      style={iceStyle}
      data-goalie={goalie || undefined}
      tabIndex={-1}
    >
      {film ? <FilmStyles href={css} /> : <Styles href={css} />}
      <h1 className="sr-only" data-spoken>
        {title}
      </h1>
      {blocks.length ? (
        <Stack label={title} open={open} onOpen={setWish}>
          {blocks.map(({ block }) => block)}
        </Stack>
      ) : (
        <section {...paintProps("black")} className="hone-home__state">
          <Poster lines={["No drills", "yet"]} cap={0.115} as="p" />
          <Button
            variant="primary"
            size="big"
            onClick={() => setRoom("drills")}
          >
            {DRILLS}
          </Button>
        </section>
      )}
      {!wide && <ToolsFoot {...tools} drills={blocks.length > 0} />}
      {film && open === "clips" ? (
        <FilmTouches
          {...props}
          film={film}
          head={wide ? head : undefined}
          shown={shown}
          show={setShown}
          more={more}
          tools={beside}
        />
      ) : (
        <HoneTouches {...props} more={more} tools={beside} />
      )}
      {room === "drills" && (
        <Library {...props} onClose={() => setRoom(undefined)} />
      )}
      {room === "film" && (
        <FilmPlace {...props} onClose={() => setRoom(undefined)} />
      )}
    </div>
  );
}
