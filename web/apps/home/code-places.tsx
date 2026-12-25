import type { ComponentProps } from "react";
import { cuts, PLACE } from "../../../packages/ui/src/numerals";

export const CODE_DIGITS = 8;
const PLACES = Array.from({ length: CODE_DIGITS }, (_, place) => place);

/** One field for a mailed code, its digits set in the places of the sign-in page. */
export function CodePlaces({
  value,
  ...input
}: Omit<ComponentProps<"input">, "value"> & { value: string }) {
  const at = Math.min(value.length, CODE_DIGITS - 1);
  return (
    <span className="auth-code has-slots">
      <span className="auth-slots" aria-hidden="true">
        {PLACES.map((place) => {
          const cut = value[place] && cuts[Number(value[place])];
          return (
            <svg
              key={place}
              viewBox="-9 -9 108 176"
              focusable="false"
              aria-hidden="true"
              className={`${cut ? "has-digit" : ""} ${place === at ? "is-at" : ""}`}
            >
              <path className="slot-cut" d={PLACE} />
              {cut && (
                <>
                  <path className="twill-rim" d={cut} />
                  <path className="twill-num" d={cut} />
                </>
              )}
              <path className="slot-at" d="M2 172H88" />
            </svg>
          );
        })}
      </span>
      <input {...input} value={value} />
    </span>
  );
}
