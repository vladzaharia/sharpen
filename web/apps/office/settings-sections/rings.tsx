import { useQuery } from "@tanstack/react-query";
import { counted } from "../../../../src/copy";
import { type Dashboard, dashboardQuery } from "../../../client";
import { HollowValue, STATUS } from "../../../ui";
import { useWorkspace } from "../../../workspace";
import { byCut, life } from "../../sharpening/stock";
import type { Picture } from "./beside";
import { typedNumber } from "./reads";

export function useRings(on: boolean) {
  const { guild } = useWorkspace();
  const { data, isLoading, failureCount } = useQuery({
    ...dashboardQuery(guild),
    enabled: on,
  });
  return {
    waiting: on && isLoading && !failureCount,
    stock: on && data ? data : undefined,
  };
}

/**
 * What is left on each ring on offer at the passes in the form, with the limit in the form marked.
 * They stand from bite to glide, so that a changed limit moves none of them.
 */
export function ringsPicture(
  stock: Dashboard | undefined,
  values: Record<string, unknown>,
): Picture | undefined {
  const rings = stock?.hollows.filter((ring) => ring.enabled).sort(byCut);
  if (!stock || !rings?.length) return;
  const stored = stock.settings;
  const settings = {
    cyclesPerBlade:
      typedNumber(values.cyclesPerBlade, [1, 20], stored.cyclesPerBlade) ??
      stored.cyclesPerBlade,
    lowRingPercent:
      typedNumber(values.lowRingPercent, [0, 50], stored.lowRingPercent) ??
      stored.lowRingPercent,
  };
  return {
    title: "Rings",
    body: (
      <ul className="office-rings">
        {rings.map((ring) => {
          const { left, full, pairs, status } = life(ring, settings);
          return (
            <li key={ring.id} data-state={status}>
              <b>
                <HollowValue id={ring.id} catalog={rings} />
              </b>
              <span className="office-rings__bar" aria-hidden="true">
                <i style={{ inlineSize: `${(left / full) * 100}%` }} />
                <i
                  style={{
                    transform: `translateX(${settings.lowRingPercent}%)`,
                  }}
                />
              </span>
              <span className="office-rings__left">
                {status && <strong>{STATUS[status].label}</strong>}
                {counted(pairs, "pair")}
              </span>
            </li>
          );
        })}
      </ul>
    ),
  };
}
