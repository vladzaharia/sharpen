import { Copy } from "lucide-react";
import { ActionLink, IconButton, toast } from "../../packages/ui/src";
import { Slab } from "../../packages/ui/src/slab";
import type { RinkGuide } from "../../src/core/rink-guides";
import type { TravelMode } from "./details/guide";
import { mapDirections, target } from "./navigation";
import { RinkSign } from "./plan/signs";
import { addressLines } from "./words";

export async function copyAddress(guide: RinkGuide) {
  try {
    await navigator.clipboard.writeText(target(guide));
    toast("Address copied");
  } catch {
    toast("Select the address to copy it.", "error");
  }
}

const MODES: { value: TravelMode; label: string }[] = [
  { value: "drive", label: "Drive" },
  { value: "transit", label: "Transit" },
  { value: "walk", label: "Walk" },
  { value: "bike", label: "Bike" },
];

/** How a person comes. The maps open with it. */
export const ComeBy = ({
  mode,
  choose,
}: {
  mode: TravelMode;
  choose: (mode: TravelMode) => void;
}) => (
  <Slab<TravelMode>
    label="How you’re coming"
    value={mode}
    onChange={choose}
    options={MODES}
  />
);

export function Directions({
  guide,
  mode,
  choose,
}: {
  guide: RinkGuide;
  mode: TravelMode;
  /** Where no plan beside it has the choice. */
  choose?: (mode: TravelMode) => void;
}) {
  const [street, town] = addressLines(guide);
  return (
    <div className="rinks-panels">
      <ul className="rinks-panels__rows">
        <li className="rinks-panels__address" data-copy>
          <RinkSign name="pin" />
          <span>
            <b>{street}</b>
            <small>{town}</small>
          </span>
          <IconButton label="Copy address" onClick={() => copyAddress(guide)}>
            <Copy aria-hidden="true" />
          </IconButton>
        </li>
      </ul>
      {choose && <ComeBy mode={mode} choose={choose} />}
      <div className="rinks-panels__maps">
        <ActionLink
          variant="primary"
          size="big"
          href={mapDirections(guide, mode, "apple")}
          target="_blank"
          rel="noopener noreferrer"
        >
          Apple Maps
        </ActionLink>
        <ActionLink
          size="big"
          href={mapDirections(guide, mode, "google")}
          target="_blank"
          rel="noopener noreferrer"
        >
          Google Maps
        </ActionLink>
      </div>
    </div>
  );
}
