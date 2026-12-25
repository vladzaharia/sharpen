import { useState } from "react";
import { clock } from "../../../src/core/game-clock";
import { ZONES } from "../../settings/fields";
import { Picks } from "./setup/answers";

/** The searched list of time zones, each with the time it is there now. */
export function ZonePicks({
  name,
  value,
  onChange,
  onPress,
}: {
  name: string;
  value: string;
  onChange: (zone: string) => void;
  onPress?: () => void;
}) {
  // The zone in use stands first, and stays there while another is chosen.
  const [first] = useState(value);
  return (
    <Picks
      name={name}
      options={[...ZONES]
        .sort((a, b) => Number(b.id === first) - Number(a.id === first))
        .map((zone) => {
          const [city = zone.name, ...rest] = zone.name.split(" · ");
          const title = rest.join(" · ");
          return {
            value: zone.id,
            label: title || city,
            under: title ? city : undefined,
            end: clock(Date.now() / 1000, zone.id),
          };
        })}
      value={[value]}
      onChange={([next = ""]) => onChange(next)}
      search="Find a time zone"
      onPress={onPress}
    />
  );
}
