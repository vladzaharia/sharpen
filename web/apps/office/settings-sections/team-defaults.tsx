import { Sweater } from "../../../../packages/ui/src/sweater";
import { Styles } from "../../../shell/styles";
import type { Picture } from "./beside";
import css from "./team-defaults.css?url";

/** A roster at its maximum is drawn only as far as it can be counted by eye. */
const DRAWN = 40;

/** The maximums in the form as the sweaters they allow. */
export function rosterPicture(
  skaters: number,
  goalies: number,
): Picture | undefined {
  const rows = [
    ["Skaters", skaters],
    ["Goalies", goalies],
  ] as const;
  const drawn = rows.filter(
    ([, count]) => Number.isInteger(count) && count > 0,
  );
  if (!drawn.length) return;
  return {
    title: "Roster maximum",
    body: (
      <div className="office-team-defaults">
        <Styles href={css} />
        {drawn.map(([name, count]) => (
          <div className="office-team-defaults__line" key={name}>
            <p>
              {name} <b>{count}</b>
            </p>
            <ol aria-hidden="true">
              {Array.from({ length: Math.min(count, DRAWN) }, (_, seat) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the seats are alike
                <li key={seat}>
                  <Sweater />
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    ),
  };
}
