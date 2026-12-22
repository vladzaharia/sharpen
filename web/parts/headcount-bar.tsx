import { HeadcountBar } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Counts: () => (
    <HeadcountBar
      counts={{ in: 11, waitlist: 2, maybe: 1, out: 3, noReply: 0 }}
    />
  ),
};
