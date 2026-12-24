import { Styles } from "../../shell/styles";
import css from "./rows-waiting.css?url";

/** The rows to come while a page is read. `said` names what is loading. */
export function RowsWaiting({ said }: { said: string }) {
  return (
    <>
      <Styles href={css} />
      <div className="grind-rows-waiting" role="status" aria-busy="true">
        <span className="sr-only">{said}</span>
        {[78, 57, 90, 66, 75, 54].map((width) => (
          <span key={width} style={{ ["--part" as string]: `${width}%` }} />
        ))}
      </div>
    </>
  );
}
