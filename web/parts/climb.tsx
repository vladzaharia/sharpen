import { Users } from "lucide-react";
import { Climb } from "../../packages/ui/src";
import type { States } from "./main";
import "./pages.css";

export const states: States = {
  "One line": () => <Climb>Lines went out at 6:40 PM</Climb>,
  "A heading with a sign": () => (
    <Climb as="h3">
      <Users />
      Who is in
      <small>11 of 12</small>
    </Climb>
  ),
  "Two ends": () => (
    <Climb wide>
      <b>Line 2</b>
      <span>Moreau, Germaine, Jonesy</span>
    </Climb>
  ),
  Level: () => <Climb level>Lines went out at 6:40 PM</Climb>,
  "Running text": () => (
    <Climb>
      Lines went out at 6:40 PM. Whoever has not answered by eight is asked once
      more, and after that the captain calls. Bring both jerseys, just in case,
      and be dressed twenty minutes before the puck drops.
    </Climb>
  ),
};
