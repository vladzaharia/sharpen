import { Layers } from "lucide-react";
import { GOALIE_TRAINING } from "../../../src/copy";
import { PlaceSign } from "../../shell/sign";

/** The sign of a training page, the one its entry in the menu has. */
export const trainingSign = (name: string) =>
  name === GOALIE_TRAINING ? (
    <PlaceSign sign="glyph:goalie-mask" name="" />
  ) : (
    <Layers />
  );

/** The name in the heaviest type, with an I nobody takes for the letter l. */
export function HeavyName({ name }: { name: string }) {
  const [before, after] = name.split("OnIce");
  if (after === undefined) return name;
  return (
    <span>
      {before}On<span className="hone-library__capital">I</span>ce{after}
    </span>
  );
}
