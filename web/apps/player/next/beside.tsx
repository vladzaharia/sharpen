import { UPCOMING } from "../../../../src/copy";
import { Touches } from "../../../shell/side";
import { useHome } from "./context";
import { IceNear } from "./ice-near";
import { ComingUp, LastGame } from "./night";

/** The side pane, the same whatever leads: the clean sheet, film, a drill or an offer. */
export function Beside({ of }: { of: string }) {
  const { ahead } = useHome();
  return (
    <Touches of={of} title={UPCOMING} paint="snow">
      <ComingUp rows={ahead} />
      <IceNear />
      <LastGame />
    </Touches>
  );
}
