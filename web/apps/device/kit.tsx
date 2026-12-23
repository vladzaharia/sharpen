import { Link } from "@tanstack/react-router";
import { encode } from "uqr";
import { CopyButton, QRCode, Segmented } from "../../../packages/ui/src";
import {
  KIT_SHEET,
  kitLink,
  kitLabels as labels,
} from "../../../src/core/kit-tags";
import { publicUrl } from "../../../src/hosts";
import { playerPaths } from "../../routes";
import { usePageDetail } from "../../use-page-search";

export function Tags() {
  const detail = usePageDetail("preference");
  const kind = detail.value === "kit.rink" ? "rink" : "bag";
  const link = kitLink(kind, location.origin);
  return (
    <div className="trip-stack">
      <Segmented
        className="trip-periods"
        label="Tag"
        hideLabel
        value={kind}
        onValueChange={(v) => detail.open(v === "rink" ? "kit.rink" : "kit")}
        options={Object.entries(labels).map(([value, label]) => ({
          value,
          label,
        }))}
      />
      <figure className="trip-tag">
        <QRCode
          label={labels[kind]}
          size={216}
          matrix={encode(link, { border: 0, ecc: "M" }).data}
        />
        <div className="trip-actions">
          <CopyButton text={link}>Copy NFC link</CopyButton>
          <a
            className="button button--secondary"
            href={publicUrl(KIT_SHEET, location.origin)}
          >
            Printable tags
          </a>
        </div>
      </figure>
      <Link
        className="button button--primary"
        to={playerPaths.schedule}
        search={{ kit: kind }}
      >
        {kind === "bag" ? "Open checklist" : "View rink details"}
      </Link>
    </div>
  );
}
