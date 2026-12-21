import type { RinkGuideId } from "../../src/core/rink-guides";
import { media } from "./maps/model";
import { photos, sources } from "./sources";

export function PhotoCredit({ index }: { index: number }) {
  return (
    <span className="rg-credit">
      <a href={photos[index]} target="_blank" rel="noopener noreferrer">
        SounderBruce
      </a>{" "}
      · September 2021 · Cropped and resized ·{" "}
      <a
        href="https://creativecommons.org/licenses/by-sa/4.0/"
        target="_blank"
        rel="noopener noreferrer"
      >
        CC BY-SA 4.0
      </a>
    </span>
  );
}
export function StreetCredit() {
  return (
    <span className="rg-credit">
      ©{" "}
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
      >
        OpenStreetMap contributors
      </a>{" "}
      ·{" "}
      <a href={media("streets.json")} download>
        Street data
      </a>{" "}
      ·{" "}
      <a
        href="https://opendatacommons.org/licenses/odbl/1-0/"
        target="_blank"
        rel="noopener noreferrer"
      >
        ODbL 1.0
      </a>
    </span>
  );
}
export function AerialCredit() {
  return (
    <a
      className="rg-credit"
      href="https://imagery.geoplatform.gov/iipp/rest/services/NAIP/NAIP_plus/ImageServer"
      target="_blank"
      rel="noopener noreferrer"
    >
      USDA NAIP · October 2023
    </a>
  );
}
export function Credits({
  id,
  evidence,
}: {
  id: RinkGuideId;
  evidence: string;
}) {
  return (
    <div className="rg-details-stack">
      <p>{evidence}</p>
      {sources[id].map(([name, links]) => (
        <section key={name}>
          <h3>{name}</h3>
          <div className="rg-list">
            {links.map(([text, href]) => (
              <a
                key={text}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {text}
              </a>
            ))}
          </div>
        </section>
      ))}
      <h3>Maps and images</h3>
      {id === "iceplex" ? (
        <>
          <div>
            East entrance
            <br />
            <PhotoCredit index={0} />
          </div>
          <div>
            Rink 1<br />
            <PhotoCredit index={1} />
          </div>
        </>
      ) : (
        <>
          <StreetCredit />
          <AerialCredit />
        </>
      )}
    </div>
  );
}
