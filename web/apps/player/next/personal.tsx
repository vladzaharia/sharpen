import { Link } from "@tanstack/react-router";
import { CalendarDays, Compass } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import { Actions, Foot, Poster } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { paintProps } from "../../../../packages/ui/src/paint";
import { UPCOMING } from "../../../../src/copy";
import { moduleOn } from "../../../../src/core/module-registry";
import { playerPaths } from "../../../routes";
import { useArrival } from "../../../shell/place";
import { useTop } from "../../../shell/stage";
import { Styles } from "../../../shell/styles";
import { useWorkspace } from "../../../workspace";
import { clubSearch } from "../shared";
import { FindIce } from "./clear";
import { ACTION, inAction } from "./parts";
import styles from "./personal.css?url";
import { Pucks } from "./pucks";

/** The first page of a server that keeps no team: the plans of the week, or the clean sheet. */
export function PersonalNext({
  plans,
  busy,
  trouble,
  calendar,
  onFocus,
}: {
  /** The plans, one under the other. Missing when there are none. */
  plans?: ReactElement;
  /** Stands where the plans will be. */
  busy?: ReactNode;
  /** What did not come. */
  trouble?: ReactNode;
  /** The way that stays when a plan is gone. */
  calendar: Ref<HTMLAnchorElement>;
  /** What has the focus among the plans. */
  onFocus(at: HTMLElement): void;
}) {
  const heading = useArrival("next", "Next");
  const scope = useWorkspace();
  const ice = moduleOn(scope, "stick-puck");
  useTop("snow");
  const search = clubSearch(scope.guild);
  const way = (
    <Foot>
      <FindIce main sign={<Compass aria-hidden />} />
      {ice ? (
        <Actions>
          <Link
            ref={calendar}
            className={ACTION}
            to={playerPaths.schedule}
            search={search}
          >
            {inAction(<CalendarDays aria-hidden />, "Calendar")}
          </Link>
        </Actions>
      ) : (
        <Link
          ref={calendar}
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          to={playerPaths.schedule}
          search={search}
        >
          <CalendarDays aria-hidden /> Calendar
        </Link>
      )}
    </Foot>
  );
  const title = (
    <h1 className="sr-only" tabIndex={-1} ref={heading}>
      Next
    </h1>
  );
  const clean = !plans && !busy && !trouble;
  if (clean)
    return (
      <>
        {title}
        <section
          {...paintProps("snow")}
          className="shell-next shell-next--clean"
          data-dress=""
          aria-label="Next"
        >
          <Poster lines={["Clean", "sheet"]} />
          <div className="shell-next__rest">{way}</div>
          <Pucks />
        </section>
      </>
    );
  return (
    <>
      <Styles href={styles} />
      {title}
      <div className="stride-personal">
        <section {...paintProps("snow")} className="stride-personal__head">
          <Poster as="h2" cap={0.17} lines={[UPCOMING]} />
        </section>
        {trouble && <div className="stride-personal__trouble">{trouble}</div>}
        {plans ? (
          <div
            className="stride-personal__plans"
            onFocusCapture={(event) => {
              if (event.currentTarget.contains(event.target))
                onFocus(event.target);
            }}
          >
            {plans}
          </div>
        ) : (
          busy && <div className="stride-personal__wait">{busy}</div>
        )}
        <section {...paintProps("snow")} className="stride-personal__foot">
          {way}
          <Pucks />
        </section>
      </div>
    </>
  );
}
