import { useSearch } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { use } from "react";
import { guideId, rinkGuide } from "../../src/core/rink-guides";
import { FrameContext } from "../shell/frame";
import { IconButton } from "../ui";
import { usePageDetail } from "../use-page-search";
import { AllRinks } from "./all";
import { Alone } from "./alone";
import { useRinkBrowser } from "./browse";
import { Guide } from "./guide";

/** A guide opened from a game, a session or a search, which stands behind it as it was. */
export default function RinkBrowser() {
  const { venue, pad, venuePage, venueTopic } = useSearch({ strict: false });
  const { show, close } = useRinkBrowser();
  const detail = usePageDetail("venuePage", ["venueTopic"]);
  const framed = use(FrameContext) !== null;
  const id = guideId(venue);
  const guide = id && rinkGuide(id);
  const sheet =
    guide && pad && /^[1-9]$/.test(pad) && guide.sheets[Number(pad) - 1]
      ? Number(pad)
      : undefined;
  const page = guide ? (
    <Guide
      key={`${id}:${sheet}`}
      over={framed}
      guide={guide}
      initialSheet={sheet}
      browse={show}
      navigation={{
        section: venuePage,
        topic: venueTopic,
        show: (page, topic) => {
          if (page === "hockey" || page === "services")
            detail.open(page, { venueTopic: topic });
          else show(guide.id, sheet, page, topic);
        },
        close: detail.close,
      }}
    />
  ) : (
    <AllRinks over={framed} onOpen={show} />
  );
  if (framed) return page;
  return (
    <Alone
      over
      bar={
        <IconButton label="Back" variant="quiet" onClick={close}>
          <ArrowLeft aria-hidden="true" />
        </IconButton>
      }
    >
      {page}
    </Alone>
  );
}
