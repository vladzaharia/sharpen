import { useEffect, useState } from "react";
import { APP_NAMES } from "../../src/core/app-names";
import { guideId, publicRinkPath, rinkGuide } from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { ProductIcon } from "../product-icon";
import { useProductTheme } from "../theme";
import { Directory } from "./directory";
import { Guide } from "./guide";
import { GuideStyles } from "./styles";

export default function RinkPage() {
  useProductTheme("player", null);
  const id = guideId(location.pathname.split("/")[2]);
  const [params, update] = useState(() => new URLSearchParams(location.search));
  useEffect(() => {
    const restore = () => update(new URLSearchParams(location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const sheet = Number(params.get("sheet"));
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
          initialSheet={sheet}
          navigation={{
            section: params.get("section") ?? undefined,
            topic: params.get("topic") ?? undefined,
            show(section, topic) {
              const url = new URL(
                publicUrl(publicRinkPath(id, sheet), location.origin),
                location.origin,
              );
              if (section !== "map") url.searchParams.set("section", section);
              if (topic) url.searchParams.set("topic", topic);
              if (url.href === location.href) return;
              history.pushState(null, "", url);
              update(url.searchParams);
            },
          }}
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
