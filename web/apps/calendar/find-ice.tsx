import { Compass } from "lucide-react";
import { createContext, use } from "react";
import { Button } from "../../../packages/ui/src";
import { usePageDetail } from "../../use-page-search";
import { usePhone } from "../device/phone-state";
import { OPEN_FIELDS } from "./words";

/** Whether this calendar can look for ice. */
export const FindsIce = createContext(false);

/** Shuts the open day and opens Find ice, where the calendar has it. */
export function useFindIce(): (() => void) | undefined {
  const here = use(FindsIce);
  const phone = usePhone();
  const { open } = usePageDetail("preference");
  if (!here || !phone || phone.unavailable) return undefined;
  return () =>
    open(
      "ice",
      Object.fromEntries(
        Object.values(OPEN_FIELDS).map((field) => [field, undefined]),
      ),
    );
}

export const FindIceMain = ({ look }: { look(): void }) => (
  <Button
    variant="primary"
    size="big"
    wide
    aria-haspopup="dialog"
    onClick={look}
  >
    <Compass aria-hidden />
    Find ice
  </Button>
);
