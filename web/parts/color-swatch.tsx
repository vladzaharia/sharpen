import { ColorSwatch } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Colors: () => (
    <div className="actions">
      <ColorSwatch value="#04182e" label="Navy" />
      <ColorSwatch value="#f8fbfc" label="White" />
      <ColorSwatch value="#c9fa3d80" label="Half lime" />
    </div>
  ),
};
