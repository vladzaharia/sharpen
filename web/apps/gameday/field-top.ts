import { useEffect } from "react";
import type { Paint } from "../../../packages/ui/src/paint";
import { useStage } from "../../shell/stage";

/** The bar takes the paint of a page that stands inside a bare one: that page clears it as it opens, so this comes after. */
export function useFieldTop(paint: Paint) {
  const { setTop } = useStage();
  // A team's paint is written anew at every render.
  const key = JSON.stringify(paint);
  useEffect(() => {
    setTop({ paint: JSON.parse(key) as Paint, quiet: false });
    return () => setTop(null);
  }, [key, setTop]);
}
