import { InlineCode } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Code: () => (
    <p>
      Run <InlineCode>npm run parts</InlineCode> first.
    </p>
  ),
  "Too long": () => (
    <p>
      <InlineCode>
        a-very-long-branch-name/redesign-of-every-single-screen-and-flow
      </InlineCode>
    </p>
  ),
};
