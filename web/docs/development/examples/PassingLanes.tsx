import { type ImageAsset, ImageCompare } from "@sharpen/ui";
import { finish, opening } from "@sharpen/ui/example-media";
import { useState } from "react";

const before: ImageAsset = {
  src: opening,
  width: 960,
  height: 540,
  alt: "The planned route has two passes and a shot.",
};
const after: ImageAsset = {
  ...before,
  src: finish,
  alt: "The puck follows the plan and reaches the net.",
};

export default function PassingLanes() {
  const [split, move] = useState(50);
  return (
    <ImageCompare
      label="Opening frame"
      before={before}
      after={after}
      value={split}
      onValueChange={move}
    />
  );
}
