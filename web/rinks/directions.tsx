import { ArrowUpRight, Copy } from "lucide-react";
import { Segmented } from "../../packages/ui/src";
import type { RinkGuide } from "../../src/core/rink-guides";
import { Button, toast } from "../ui";
import type { TravelMode } from "./details/guide";

import { mapDirections, target } from "./navigation";
export function DirectionsMode({
  mode,
  choose,
}: {
  mode: TravelMode;
  choose: (mode: TravelMode) => void;
}) {
  return (
    <Segmented
      label="Travel mode"
      hideLabel
      options={[
        { label: "Drive", value: "drive" },
        { label: "Transit", value: "transit" },
        { label: "Walk", value: "walk" },
        { label: "Bike", value: "bike" },
      ]}
      value={mode}
      onValueChange={(v) => choose(v as TravelMode)}
    />
  );
}

export function Directions({
  guide,
  mode,
  choose,
}: {
  guide: RinkGuide;
  mode: TravelMode;
  choose: (mode: TravelMode) => void;
}) {
  const address = target(guide);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      toast("Address copied");
    } catch {
      toast("Select the address to copy it.", "error");
    }
  }
  return (
    <div className="rg-details-stack">
      <p className="rg-address">{address}</p>
      <DirectionsMode mode={mode} choose={choose} />
      <div className="rg-list">
        <a
          href={mapDirections(guide, mode, "apple")}
          target="_blank"
          rel="noopener noreferrer"
        >
          Apple Maps
          <ArrowUpRight size={17} />
        </a>
        <a
          href={mapDirections(guide, mode, "google")}
          target="_blank"
          rel="noopener noreferrer"
        >
          Google Maps
          <ArrowUpRight size={17} />
        </a>
      </div>
      <Button onClick={copy}>
        <Copy size={18} />
        Copy address
      </Button>
    </div>
  );
}
