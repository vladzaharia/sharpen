import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { SearchField } from "../../packages/ui/src";
import type { RinkGuide } from "../../src/core/rink-guides";
import { Button } from "../ui";
import type { Survey } from "./maps/model";
import { roomDestination } from "./maps/rooms";
import { travelMode } from "./navigation";

export function Finder({
  survey,
  guide,
  rooms,
  onPick,
}: {
  survey: Survey;
  guide: RinkGuide;
  rooms: boolean;
  onPick: (id: string) => void;
}) {
  const [query, search] = useState("");
  const text = query.toLowerCase().trim();
  const number = /^(?:(?:lr|locker\s*room|room)\s*)?#?\s*(\d{1,2})$/.exec(
    text,
  )?.[1];
  const match = number ? roomDestination(guide.id, survey, number) : undefined;
  const unknown = number && !match?.startsWith("l");
  const door = ([key]: [string, unknown]) => /^l\d+$/.test(key);
  const places = Object.entries(survey.places);
  const numbered = places
    .filter(door)
    .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)));
  const general = places.filter((row) => !door(row));
  const list = rooms
    ? [
        ...numbered,
        ...general.filter(([k]) =>
          [
            "roomArea",
            guide.id === "angel" ? "arena" : "desk",
            "corridor",
          ].includes(k),
        ),
      ]
    : [...general, ...numbered];
  const items = list.filter(([key, p]) => {
    if (number) return key === match;
    if (!text) return true;
    return text
      .split(/\s+/)
      .every((word) =>
        [p.name, p.hint, p.terms].join(" ").toLowerCase().includes(word),
      );
  });
  const trips =
    !rooms && text && !number
      ? Object.entries(survey.trips).filter(([id, t]) => {
          const labels = {
            drive: "parking drive",
            transit: "transit",
            walk: "walk bike",
            bike: "bike",
          };
          const mode = travelMode(id);
          const terms = [
            t.name,
            t.hint,
            labels[mode],
            survey.places[t.entrance]?.name,
          ]
            .join(" ")
            .toLowerCase();
          return text.split(/\s+/).every((word) => terms.includes(word));
        })
      : [];
  return (
    <div className="rg-details-stack">
      {rooms && <p>{survey.rooms}</p>}
      <SearchField
        label={rooms ? "Find a locker room" : "Find a place"}
        placeholder={
          rooms ? "Room number or name" : "Rink, locker room or service"
        }
        hideLabel
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {unknown && <p>Confirm the door with rink staff.</p>}
      {items.length + trips.length === 0 ? (
        <div className="rg-actions">
          No mapped location.
          <Button
            onClick={() => onPick(guide.id === "angel" ? "arena" : "desk")}
          >
            Find staff
          </Button>
        </div>
      ) : (
        <div className="rg-list">
          {[...items, ...trips.map(([key, t]) => [`@${key}`, t] as const)].map(
            ([key, p]) => (
              <button key={key} type="button" onClick={() => onPick(key)}>
                <span>
                  <strong>{p.name}</strong>
                  <span>{p.hint}</span>
                </span>
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
