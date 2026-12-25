import { Clapperboard, Layers } from "lucide-react";
import { Action, Actions, Button } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { DRILLS } from "../../../../src/copy";
import { DetailsPlace } from "../../../shell/place";
import { Sign } from "../../../shell/sign";
import type { HomeProps } from "../hub";
import { desk } from "../places";
import { PrivacyFoot } from "../privacy-ways";
import { FILM_PLACE } from "./doors";

export type Room = "film" | "drills" | "steps";

/** What stands open on the home whichever strip is: the Captain's two desks,
 * then the two rooms. */
export function Tools({
  data,
  staff,
  go,
  plus,
  open,
  drills = true,
}: Pick<HomeProps, "data" | "staff" | "go"> & {
  plus: boolean;
  open(room: Room): void;
  /** The page itself already leads to the drills. */
  drills?: boolean;
}) {
  return (
    <>
      <Actions className="hone-home__tools">
        {plus && (
          <>
            {desk(data, staff).map((door) => (
              <Action
                key={door.name}
                sign={<Sign of={door.sign} />}
                onClick={() => go(...door.go)}
              >
                {door.name}
              </Action>
            ))}
            <Action
              sign={<Clapperboard aria-hidden />}
              aria-haspopup="dialog"
              onClick={() => open("film")}
            >
              {FILM_PLACE}
            </Action>
          </>
        )}
        {drills && (
          <Action
            sign={<Layers aria-hidden />}
            aria-haspopup="dialog"
            onClick={() => open("drills")}
          >
            {DRILLS}
          </Action>
        )}
        <DetailsPlace />
      </Actions>
      {plus && (
        <PrivacyFoot
          guild={data.guildId}
          staff={staff}
          open={() => go("privacy")}
        />
      )}
    </>
  );
}

/** In the pane beside them. */
export const ToolsBeside = (props: Parameters<typeof Tools>[0]) =>
  props.plus ? (
    <Tools {...props} />
  ) : (
    props.drills && (
      <Button wide onClick={() => props.open("drills")}>
        <Layers aria-hidden /> {DRILLS}
      </Button>
    )
  );

/** Under the strips, where no pane stands beside them. */
export const ToolsFoot = (props: Parameters<typeof Tools>[0]) => (
  <div {...paintProps("black")} className="hone-home__foot">
    <Tools {...props} />
  </div>
);
