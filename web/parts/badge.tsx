import { Badge } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Tones: () => (
    <div className="actions">
      <Badge>Cancelled</Badge>
      <Badge tone="success">Sharpened</Badge>
      <Badge tone="warning">Low</Badge>
      <Badge tone="error">Post failed</Badge>
    </div>
  ),
  Filled: () => (
    <div className="actions">
      <Badge fill="neutral">Full</Badge>
      <Badge fill="warning">Low</Badge>
      <Badge fill="danger">Empty</Badge>
    </div>
  ),
  "Too long": () => (
    <Badge tone="warning">
      Likely suspension until the league answers the captain
    </Badge>
  ),
};
