import { Layers } from "lucide-react";
import { Action, Actions } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { DRILLS } from "../../../../src/copy";
import { DetailsPlace } from "../../../shell/place";

/** Under the strips, where no pane stands beside them. Without strips the page
 * itself already leads to the drills. */
export const ToolsFoot = ({ onDrills }: { onDrills?(): void }) => (
  <div {...paintProps("black")} className="hone-home__foot">
    <Actions className="hone-home__tools">
      {onDrills && (
        <Action
          sign={<Layers aria-hidden />}
          aria-haspopup="dialog"
          onClick={onDrills}
        >
          {DRILLS}
        </Action>
      )}
      <DetailsPlace />
    </Actions>
  </div>
);
