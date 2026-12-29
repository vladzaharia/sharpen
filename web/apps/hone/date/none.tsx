import { Button, Poster } from "../../../../packages/ui/src";
import { MANAGE_FILM, SCRIMMAGES, TRAINING_TITLES } from "../../../../src/copy";
import { PageBack } from "../../../shell/back";
import type { Visit } from "../data";
import { Bare } from "../empty/art";
import { broken } from "../replay/answer";
import { Band } from "../review/band";

/** An address of scrimmages, before the first one is on film. */
export function NoScrimmage({
  staff,
  busy,
  go,
  onBack,
}: {
  staff: boolean;
  busy: boolean;
  go: (visit: Visit) => void;
  onBack: () => void;
}) {
  return (
    <div className="hone-frame">
      <PageBack onBack={onBack} disabled={busy} />
      <Band head={{ id: "hone.scrimmages", title: SCRIMMAGES }} paint="plus">
        <Bare of="scrimmages" />
        <Poster lines={broken("No scrimmage on film yet")} cap={0.16} />
        <Button
          variant="primary"
          size="big"
          className="hone-frame__act"
          disabled={busy}
          onClick={() => go(staff ? { page: "video" } : { page: "onice" })}
        >
          {staff ? MANAGE_FILM : TRAINING_TITLES.onice}
        </Button>
      </Band>
    </div>
  );
}
