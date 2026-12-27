import { UPCOMING } from "../../../../src/copy";
import { Touches } from "../../../shell/side";
import { useHome } from "./context";
import { IceNear, useIceNear } from "./ice-near";
import { ComingUp, LastGame } from "./night";

/** The side pane, the same whatever leads: the clean sheet, film, a drill or an offer. */
export function Beside({ of }: { of: string }) {
  const { ahead, data } = useHome();
  const ice = useIceNear();
  const last = data.lastGame;
  if (!ahead.length && !ice.length)
    return last ? (
      <Touches of={of} title="Details" paint="snow">
        <LastGame />
      </Touches>
    ) : null;
  return (
    <Touches of={of} title={UPCOMING} paint="snow">
      <ComingUp rows={ahead} />
      <IceNear />
      <LastGame />
    </Touches>
  );
}
