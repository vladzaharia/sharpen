import { GAME_FILM } from "../../../src/copy";
import { PageBack } from "../../shell/back";
import { Pending } from "../../ui";

/** A page of this place while it is read, with its way back from the start. `film` is a replay that
 * stands at the address of another place, such as a scrimmage's. */
export const HoneWaiting = ({
  back,
  film,
}: {
  back?: () => void;
  film?: boolean;
}) => (
  <>
    {back && <PageBack onBack={back} />}
    <Pending page head={film ? [GAME_FILM, "black"] : undefined} />
  </>
);
