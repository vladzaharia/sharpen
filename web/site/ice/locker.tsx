import { renderToStaticMarkup } from "react-dom/server";
import { HockeySweater } from "../../entry-sweater";

const sweaters = [
  { name: "Rae", number: "9" },
  { name: "Lu", number: "27" },
  { name: "Sam", number: "7" },
];

export const rack = renderToStaticMarkup(
  <div className="locker" aria-hidden>
    <div className="rail">
      <div className="rail-line">
        <i />
        <i />
      </div>
      {sweaters.map(({ name, number }, index) => (
        <div key={number} className={`sweater-slot slot${index}`}>
          <HockeySweater identity={{ name, number }} />
        </div>
      ))}
    </div>
  </div>,
  { identifierPrefix: "bench-" },
);

export const cover = renderToStaticMarkup(
  <div className="cover" aria-hidden>
    <div className="call-up">
      <span>Remy accepts</span>
      <span>Lineup updated</span>
    </div>
    <HockeySweater identity={{ name: "Remy", number: "30" }} />
  </div>,
  { identifierPrefix: "cover-" },
);
