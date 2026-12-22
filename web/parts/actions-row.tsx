import { Ellipsis, Navigation, Phone, SquarePen } from "lucide-react";
import { Action, Actions } from "../../packages/ui/src";
import type { States } from "./main";
import { OnPaints } from "./shared/paints";

const Four = () => (
  <Actions>
    <Action sign={<Phone aria-hidden />}>Running late</Action>
    <Action sign={<SquarePen aria-hidden />}>Add note</Action>
    <Action sign={<Navigation aria-hidden />} href="#rink">
      Directions
    </Action>
    <Action sign={<Ellipsis aria-hidden />}>Details</Action>
  </Actions>
);

export const states: States = {
  Four,
  "Blocked and disabled": () => (
    <Actions>
      <Action sign={<Phone aria-hidden />} blocked="Calling needs a signal">
        Call
      </Action>
      <Action sign={<SquarePen aria-hidden />} disabled>
        Note
      </Action>
      <Action sign={<Ellipsis aria-hidden />}>Details</Action>
    </Actions>
  ),
  "On every paint": () => (
    <OnPaints>
      <Four />
    </OnPaints>
  ),
};
