import { Link } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import type { ReactNode } from "react";
import { Block, Stack } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { playerPaths } from "../../routes";
import { useWorkspace } from "../../workspace";
import { ACTION, inAction } from "../player/next/parts";
import { playerSearch } from "../player/shared";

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
export function CalendarAction() {
  const { guild } = useWorkspace();
  return (
    <Link
      className={ACTION}
      to={playerPaths.schedule}
      search={playerSearch(guild)}
    >
      {inAction(<CalendarDays aria-hidden />, "Calendar")}
    </Link>
  );
}
