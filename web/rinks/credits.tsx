import { Group } from "../../packages/ui/src";
import type { RinkGuideId } from "../../src/core/rink-guides";
import { media, type Survey } from "./maps/model";
import { Way } from "./rows";
import { photos, sources } from "./sources";

export function PhotoCredit({ index }: { index: number }) {
  return (
    <span className="rink-panel__credit">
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
export function Sources({ id, survey }: { id: RinkGuideId; survey: Survey }) {
  const open = "https://www.openstreetmap.org/copyright";
  return (
    <div className="rink-panel">
      <p className="rink-panel__told">{survey.evidence}</p>
      {sources[id].map(([name, links]) => (
        <Group key={name} name={name}>
          <ul className="rink-panel__rows">
            {links.map(([text, href]) => (
              <Way key={text} name={text} href={href} />
            ))}
          </ul>
        </Group>
      ))}
      <Group name="Maps and pictures">
        {id === "iceplex" ? (
          <ul className="rink-panel__rows">
            <li className="rink-panel__fact">
              <b>East entrance</b>
              <PhotoCredit index={0} />
            </li>
            <li className="rink-panel__fact">
              <b>Rink 1</b>
              <PhotoCredit index={1} />
            </li>
          </ul>
        ) : (
          <ul className="rink-panel__rows">
            <Way name="© OpenStreetMap contributors" href={open} />
            <Way name="Street data" href={media("streets.json")} />
            <Way
              name="ODbL 1.0"
              href="https://opendatacommons.org/licenses/odbl/1-0/"
            />
            <Way
              name="USDA NAIP, October 2023"
              href="https://imagery.geoplatform.gov/iipp/rest/services/NAIP/NAIP_plus/ImageServer"
            />
          </ul>
        )}
      </Group>
    </div>
  );
}
