import type { Ref } from "react";
/** "Skaters 15 of 15" with one tick per spot. */
export function CapacityTicks({
  ref,
  label,
  filled,
  capacity,
}: {
  ref?: Ref<HTMLDivElement>;
  label: string;
  filled: number;
  capacity: number;
}) {
  const taken = Math.min(filled, capacity);
  return (
    <div ref={ref} className="nr-capacity">
      <span>
        {label} <b>{filled}</b> of {capacity}
      </span>
      {Number.isInteger(capacity) && capacity > 0 && capacity <= 100 && (
        <span className="nr-capacity__ticks" aria-hidden="true">
          {Array.from({ length: capacity }, (_, spot) => (
            <i
              // biome-ignore lint/suspicious/noArrayIndexKey: the spots are a fixed count
              key={spot}
              className={spot < taken ? "on" : undefined}
            />
          ))}
        </span>
      )}
    </div>
  );
}
