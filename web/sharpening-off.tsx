import type { ReactNode } from "react";
import { EmptyPage } from "./apps/office/states";
import { Sign } from "./shell/sign";

/** The closed page: the fact and one way on, in the form of any page with nothing on it. */
export function SharpeningOff({ action }: { action: ReactNode }) {
  return (
    <EmptyPage sign={<Sign of="skates" />} action={action}>
      Sharpening is off
    </EmptyPage>
  );
}
