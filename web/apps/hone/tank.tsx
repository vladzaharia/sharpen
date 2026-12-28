import { type CSSProperties, useLayoutEffect, useRef } from "react";
import { useReducedMotion } from "../../../packages/ui/src";
import { onResize } from "../../../packages/ui/src/climb";
import { type Tank, tankLabel } from "./credit-view";

export const share = (v: number) => ({ "--v": v }) as CSSProperties;
export const units = (count: number, state?: "left" | "held") =>
  Array.from({ length: count }, (_, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: units have no other name
    <i key={`${state}${i}`} data-is={state} />
  ));

/** More strips than this cannot be counted any more. */
const COUNTABLE = 60;

/** A player's credits are strips to count; a team's hundreds are lengths. */
export function TankBar({
  tank,
  className,
}: {
  tank: Tank;
  className?: string;
}) {
  const { included, extra } = tank;
  const solid = included + extra > COUNTABLE;
  // More than the month gives was taken from the extra ones.
  const left = Math.min(tank.left, included);
  const held = Math.min(tank.held, included - left);
  const used = Math.max(0, included - left - held);
  const bar = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const before = useRef<string[]>(undefined);
  const key = [left, held, used, extra].join();

  useLayoutEffect(() => {
    const all = [...(bar.current?.querySelectorAll("i") ?? [])];
    if (bar.current && key) {
      const was = before.current;
      before.current = all.map((unit) => unit.dataset.is ?? "");
      if (still) return;
      if (!was) {
        all.forEach((unit, i) => {
          unit.animate(
            [
              {
                transform: solid ? "scaleX(0)" : "translateY(60%) scaleY(0)",
                transformOrigin: "0 100%",
              },
              { transform: "none", transformOrigin: "0 100%" },
            ],
            {
              duration: 340,
              delay: (i / all.length) * 260,
              easing: "cubic-bezier(.34,1.3,.64,1)",
              fill: "backwards",
            },
          );
        });
      } else if (!solid) {
        // A credit that is spent jumps out of the row and lands hollow.
        let spent = 0;
        for (let i = all.length - 1; i >= 0; i--) {
          const unit = all[i];
          if (!unit || was[i] !== "left" || unit.dataset.is === "left")
            continue;
          unit.animate(
            [
              { transform: "none", background: "var(--ink)" },
              {
                transform: "translateY(-64px)",
                background: "var(--ink)",
                offset: 0.4,
              },
              { transform: "translateY(5px)", offset: 0.8 },
              { transform: "none" },
            ],
            {
              duration: 480,
              delay: 80 + spent++ * 45,
              easing: "cubic-bezier(.3,.7,.4,1)",
              fill: "backwards",
            },
          );
        }
      }
    }
  }, [key, solid, still]);

  // Its parts lean with its height, and the numbers under it stand below their own part.
  useLayoutEffect(() => {
    const own = bar.current;
    if (!own) return;
    const lean = () => {
      const slant = Number.parseFloat(
        getComputedStyle(own).getPropertyValue("--slant"),
      );
      own.parentElement?.style.setProperty(
        "--lean",
        `${Math.round(own.offsetHeight * Math.tan((Math.abs(slant || 0) * Math.PI) / 180))}px`,
      );
    };
    lean();
    return onResize(own, lean);
  }, []);

  return (
    <div
      ref={bar}
      className={className ? `hone-tank ${className}` : "hone-tank"}
      role="img"
      aria-label={tankLabel(tank)}
      data-solid={solid || undefined}
    >
      {included > 0 && (
        <span style={share(included)}>
          {solid ? (
            <>
              {left > 0 && <i data-is="left" style={share(left)} />}
              {held > 0 && <i data-is="held" style={share(held)} />}
              {used > 0 && <i style={share(used)} />}
            </>
          ) : (
            <>
              {units(left, "left")}
              {units(held, "held")}
              {units(used)}
            </>
          )}
        </span>
      )}
      {extra > 0 && (
        <span style={share(extra)}>
          {solid ? <i data-is="left" style={share(1)} /> : units(extra, "left")}
        </span>
      )}
    </div>
  );
}
