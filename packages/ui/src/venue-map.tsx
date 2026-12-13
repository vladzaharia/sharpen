import {
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { IconButton } from "./buttons.js";
import { Fieldset } from "./choices.js";

export type MapPlace = {
  id: string;
  label: string;
  detail?: string;
  x: number;
  y: number;
};

type Size = { width: number; height: number; target: number };
type Group = { x: number; y: number; indexes: number[] };

// Percentages follow the supplied plan's physical axes in every writing direction.
// Nearby pins share a target. The key always includes every accessible place.
function markers(places: readonly MapPlace[], { width, height, target }: Size) {
  const groups: Group[] = [];
  if (!width || !height) return groups;
  const point = (value: number, size: number) =>
    Math.max(target / 2, Math.min(size - target / 2, (value * size) / 100));
  for (const [index, place] of places.entries()) {
    if (![place.x, place.y].every((n) => n >= 0 && n <= 100)) continue;
    const x = point(place.x, width);
    const y = point(place.y, height);
    const group = groups.find(
      (mark) =>
        Math.abs(x - mark.x) < target + 4 && Math.abs(y - mark.y) < target + 4,
    );
    if (group) group.indexes.push(index);
    else groups.push({ x, y, indexes: [index] });
  }
  return groups;
}

export function VenueMap({
  label,
  places,
  value,
  onValueChange,
  name,
  disabled = false,
  children,
  empty = "No places.",
  aspect = 1.6,
}: {
  label: string;
  places: readonly MapPlace[];
  value: string;
  onValueChange: (id: string) => void;
  name?: string;
  disabled?: boolean;
  children: ReactNode;
  empty?: string;
  aspect?: number;
}) {
  const plan = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLSpanElement>(null);
  const field = useId();
  const [size, measure] = useState<Size>({ width: 0, height: 0, target: 0 });
  useLayoutEffect(() => {
    const area = plan.current;
    const hit = target.current;
    if (!area || !hit) return;
    const refresh = () => {
      const next = {
        width: area.clientWidth,
        height: area.clientHeight,
        target: hit.offsetWidth,
      };
      measure((prev) =>
        prev.width === next.width &&
        prev.height === next.height &&
        prev.target === next.target
          ? prev
          : next,
      );
    };
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(area);
    observer.observe(hit);
    return () => observer.disconnect();
  }, []);
  const active = places.findIndex((p) => p.id === value);
  return (
    <Fieldset label={label} disabled={disabled} className="ui-venue">
      <div
        ref={plan}
        className="ui-venue-plan"
        style={{
          aspectRatio: Number.isFinite(aspect) && aspect > 0 ? aspect : 1.6,
        }}
      >
        <span ref={target} className="ui-venue-size" aria-hidden />
        <div aria-hidden className="ui-venue-drawing">
          {children}
        </div>
        {!size.width &&
          places.map(
            (place, index) =>
              place.x >= 0 &&
              place.x <= 100 &&
              place.y >= 0 &&
              place.y <= 100 && (
                <span
                  key={place.id}
                  className="ui-venue-pin"
                  aria-hidden
                  data-active={index === active || undefined}
                  style={{ left: `${place.x}%`, top: `${place.y}%` }}
                >
                  <span>{index + 1}</span>
                </span>
              ),
          )}
        {markers(places, size).map(({ x, y, indexes }) => {
          const here = indexes.indexOf(active);
          const next = indexes[(here + 1) % indexes.length];
          const place = next === undefined ? undefined : places[next];
          if (!place || next === undefined) return null;
          const many = indexes.length > 1;
          const index = here === -1 ? next : active;
          return (
            <IconButton
              key={places[indexes[0] ?? -1]?.id}
              variant="quiet"
              label={
                many
                  ? `${index + 1}. Show ${place.label}, ${indexes.length} nearby places`
                  : `${index + 1}. Show ${place.label}`
              }
              className="ui-venue-pin"
              style={{ left: x, top: y }}
              aria-pressed={many ? undefined : here !== -1}
              data-active={here !== -1 || undefined}
              data-shared={many || undefined}
              onClick={() => onValueChange(place.id)}
            >
              <span aria-hidden>{index + 1}</span>
            </IconButton>
          );
        })}
      </div>
      {places.length > 0 ? (
        <div className="ui-venue-key">
          {places.map((place, index) => (
            <label key={place.id}>
              <input
                type="radio"
                name={name ?? field}
                value={place.id}
                checked={index === active}
                onChange={() => onValueChange(place.id)}
              />
              <span className="ui-venue-number" aria-hidden>
                {index + 1}
              </span>
              <span>
                {place.label}
                {place.detail && (
                  <span className="ui-venue-detail">{place.detail}</span>
                )}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p>{empty}</p>
      )}
    </Fieldset>
  );
}
