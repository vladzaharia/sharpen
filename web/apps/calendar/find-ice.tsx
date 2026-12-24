import { Compass } from "lucide-react";
import { createContext, use } from "react";
import { Button } from "../../../packages/ui/src";
import { usePageDetail } from "../../use-page-search";
import { usePhone } from "../device/phone-state";
import { openFields } from "./words";

/** Whether this calendar can look for ice. */
export const FindsIce = createContext(false);

/** Shuts the open day and turns Find ice on, where the calendar has it. */
export function useFindIce(): (() => void) | undefined {
  const here = use(FindsIce);
  const phone = usePhone();
  const { open } = usePageDetail("preference");
  if (!here || !phone || phone.unavailable) return undefined;
  return () => {
    phone.refresh();
    open("ice", openFields({}));
  };
}

export const FindIceMain = ({ look }: { look(): void }) => (
  <Button variant="primary" size="big" wide onClick={look}>
    <Compass aria-hidden />
    Find ice
  </Button>
);
