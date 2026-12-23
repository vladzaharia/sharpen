import { NO_GOALIE } from "../../../../src/copy";
import { PlaceSign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import styles from "./no-goalie.css?url";

/** The black line under the strip of a game whose net is still open. */
export function NoGoalie() {
  return (
    <>
      <Styles href={styles} />
      <div className="stride-no-goalie" role="status">
        <PlaceSign sign="glyph:goalie-mask" name="" />
        <span>{`${NO_GOALIE} yet`}</span>
      </div>
    </>
  );
}
