import "./css/data.css";

/** "Skaters 15 of 15" with one tick per spot. */
export function CapacityTicks({
  label,
  filled,
  capacity,
}: {
  label: string;
  filled: number;
  capacity: number;
}) {
  const taken = Math.min(filled, capacity);
  return (
    <div className="nr-capacity">
      <span>
        {label} <b>{filled}</b> of {capacity}
      </span>
      <span className="nr-capacity__ticks" aria-hidden="true">
        {Array.from({ length: capacity }, (_, spot) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: the spots are a fixed count
            key={spot}
            className={spot < taken ? "on" : undefined}
          />
        ))}
      </span>
    </div>
  );
}
