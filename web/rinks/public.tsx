import { APP_NAMES } from "../../src/core/app-names";
import { guideId, rinkGuide } from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { ProductIcon } from "../product-icon";
import { useProductTheme } from "../theme";
import { Directory } from "./directory";
import { Guide, GuideStyles } from "./guide";

export default function RinkPage() {
  useProductTheme("player");
  const id = guideId(location.pathname.split("/")[2]);
  const brand = (
    <a
      className="rg-brand display"
      href={publicUrl("/docs/player/app", location.origin)}
    >
      <ProductIcon app="player" alt="" width="32" height="32" />
      {APP_NAMES.player}
    </a>
  );
  return (
    <main className="rg-public">
      {id ? (
        <Guide
          guide={rinkGuide(id)}
          brand={brand}
          initialSheet={Number(
            new URLSearchParams(location.search).get("sheet"),
          )}
        />
      ) : (
        <div className="rg rg-index">
          <GuideStyles />
          <header className="rg-top">{brand}</header>
          <h1>Seattle rink guides</h1>
          <Directory />
        </div>
      )}
    </main>
  );
}
