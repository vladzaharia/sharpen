import { ChevronLeft, RotateCw } from "lucide-react";
import { useContext } from "react";
import { Button, IconButton, Poster } from "../../../../packages/ui/src";
import { ApiError } from "../../../client";
import { PageBack } from "../../../shell/back";
import { PaneContext } from "../../../shell/frame";
import { Touches } from "../../../shell/side";
import type { Visit } from "../data";
import { ClipsWaiting } from "../learn/clips-waiting";
import { posterLines } from "../library-words";
import { Band, CLIPS, type Head, MINE, Rink, TEAM } from "./band";

/** Which page of findings an address leads to, before anything is read. */
export function findingsAt(
  { page, player, detail, example, film, filters }: Visit,
  staff: boolean,
): Head | undefined {
  if (example || film) return;
  if (page === "watch") return CLIPS;
  if (page === "team") return TEAM;
  if (page === "review") return staff && !player ? TEAM : MINE;
  const subject = filters?.subject;
  const own = staff
    ? subject?.startsWith("player-")
    : !subject || subject === "personal";
  if (
    own &&
    (page === "findings" || (page === "goalies" && detail === "findings"))
  )
    return MINE;
}

function Back({ onBack }: { onBack: () => void }) {
  return (
    <PageBack onBack={onBack}>
      <IconButton label="Back" variant="quiet" onClick={onBack}>
        <ChevronLeft size={22} aria-hidden />
      </IconButton>
    </PageBack>
  );
}

/** The side area keeps its place, so that the band has one width from the first moment. */
function Beside({ head: { id, title } }: { head: Head }) {
  return useContext(PaneContext)?.pane ? (
    <Touches of={id} title={title} paint="plus" beside>
      <div className="hone-frame__side" />
    </Touches>
  ) : null;
}

/** The page before its film is read: the same band and a place for its games. */
export function FindingsWaiting({
  head,
  onBack,
}: {
  head: Head;
  onBack: () => void;
}) {
  if (head === CLIPS)
    return (
      <div className="hone-frame hone-clips" aria-busy="true">
        <Back onBack={onBack} />
        <ClipsWaiting />
      </div>
    );
  return (
    <div className="hone-frame" aria-busy="true">
      <Back onBack={onBack} />
      <Band head={head} paint="plus" waiting>
        <p className="sr-only" role="status">
          Loading {head.title}
        </p>
        <div className="hone-frame__games" aria-hidden>
          <i className="hone-frame__games-wait" />
        </div>
        <Rink waiting />
      </Band>
      <Beside head={head} />
    </div>
  );
}

/** The page whose film did not come: why, and the way to ask again. A refusal keeps the
 * server's own words. */
export function FindingsUnread({
  head,
  error,
  retry,
  onBack,
}: {
  head: Head;
  error: Error;
  retry: () => void;
  onBack: () => void;
}) {
  const off = !navigator.onLine;
  const refused =
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 429;
  return (
    <div className="hone-frame">
      <Back onBack={onBack} />
      <Band head={head} paint="steel">
        <Rink />
        <div role="alert">
          <Poster
            lines={
              off
                ? ["No signal"]
                : refused
                  ? posterLines(error.message)
                  : ["Couldn’t load", head.title.toLowerCase()]
            }
            cap={0.16}
          />
        </div>
        {!refused && (
          <Button
            variant="primary"
            size="big"
            className="hone-frame__act"
            onClick={retry}
          >
            <RotateCw size={20} aria-hidden />
            Try again
          </Button>
        )}
      </Band>
      <Beside head={head} />
    </div>
  );
}

/** A link to a clip that is no longer there. */
export function ClipGone({
  act,
  onBack,
}: {
  act: { label: string; go: () => void };
  onBack: () => void;
}) {
  return (
    <div className="hone-frame">
      <Back onBack={onBack} />
      <Band head={CLIPS} paint="plus">
        <Rink />
        <Poster lines={["Clip", "unavailable"]} cap={0.16} />
        <Button
          variant="primary"
          size="big"
          className="hone-frame__act"
          onClick={act.go}
        >
          {act.label}
        </Button>
      </Band>
    </div>
  );
}
