import { Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import type { ReactNode } from "react";
import { Block, Stack } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { Paint } from "../../../packages/ui/src/paint";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";
import { ACTION, inAction } from "../player/next/parts";
import { clubSearch } from "../player/shared";

/** A trip page with one block: nothing waits below it. */
export function Alone({
  paint,
  name,
  children,
}: {
  paint: Paint;
  name: string;
  children: ReactNode;
}) {
  return (
    <div className="shell-next__jobs">
      <Stack label="Trip" open="trip" onOpen={() => {}}>
        {[
          <Block key="trip" id="trip" paint={paint} shut={{ name }}>
            {children}
          </Block>,
        ]}
      </Stack>
    </div>
  );
}
/** The one way on from a page without a trip. */
export function CalendarWay() {
  const { guild } = useWorkspace();
  return (
    <Link
      className={buttonClass({ variant: "primary", size: "big", wide: true })}
      to={playerPaths.schedule}
      search={clubSearch(guild)}
    >
      <CalendarDays aria-hidden />
      Calendar
    </Link>
  );
}
export function CalendarAction() {
  const { guild } = useWorkspace();
  return (
    <Link
      className={ACTION}
      to={playerPaths.schedule}
      search={clubSearch(guild)}
    >
      {inAction(<CalendarDays aria-hidden />, "Calendar")}
    </Link>
  );
}
