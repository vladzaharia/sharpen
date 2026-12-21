import { useSearch } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { guideId, rinkGuide } from "../../src/core/rink-guides";
import { Modal } from "../ui";
import { useRinkBrowser } from "./browse";
import { Directory } from "./directory";
import { Guide } from "./guide";
import { GuideStyles } from "./styles";

export default function RinkBrowser() {
  const { venue, pad, venuePage, venueTopic } = useSearch({ strict: false });
  const { show, close } = useRinkBrowser();
  const id = guideId(venue);
  const guide = id && rinkGuide(id);
  const sheet =
    guide && pad && /^[1-9]$/.test(pad) && guide.sheets[Number(pad) - 1]
      ? Number(pad)
      : undefined;
  return (
    <Modal
      key={id ?? "seattle"}
      title={guide ? "Rink guide" : "Seattle rinks"}
      titleContent={
        guide && (
          <button
            type="button"
            className="rg-choose-venue"
            onClick={() => show()}
            aria-haspopup="dialog"
          >
            <span>{guide.name}</span>
            <ChevronDown size={18} aria-hidden />
            <span className="sr-only"> · Seattle rinks</span>
          </button>
        )
      }
      onClose={close}
      wide
      className="rg-browser"
    >
      {guide ? (
        <Guide
          key={sheet}
          guide={guide}
          initialSheet={sheet}
          browse={show}
          navigation={{
            section: venuePage,
            topic: venueTopic,
            show: (page, topic) => show(guide.id, sheet, page, topic),
          }}
        />
      ) : (
        <div className="rg">
          <GuideStyles />
          <Directory browse={show} />
        </div>
      )}
    </Modal>
  );
}
