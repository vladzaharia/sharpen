import { CopyButton } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Copy: () => <CopyButton text="4481-2297">Copy code</CopyButton>,
  Unavailable: () => <CopyButton text="4481-2297" disabled />,
};
