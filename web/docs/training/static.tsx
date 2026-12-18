import { renderToStaticMarkup } from "react-dom/server";
import { levels, ratingFor } from "../../../src/training/practice";
import { defaults, findDrills } from "./library";

// If either signed script is blocked, native disclosures still teach every drill.
export function staticDrills() {
  return renderToStaticMarkup(
    <div className="training-static">
      {findDrills(defaults).map(({ x }) => (
        <details key={x.id}>
          <summary>
            {x.title} · {x.minutes} min · {x.players} ·{" "}
            {levels[ratingFor(x).difficulty]}
          </summary>
          <div id={x.id}>
            <p>{x.gear}</p>
            <p>{x.setup}</p>
            <p>{x.space[1]}</p>
            {x.rotation && <p>{x.rotation}</p>}
            <ol>
              {x.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p>{x.target}</p>
          </div>
        </details>
      ))}
    </div>,
  );
}
