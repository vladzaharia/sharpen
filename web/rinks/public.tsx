import { useEffect, useState } from "react";
import { APP_NAMES } from "../../src/core/app-names";
import { guideId, publicRinkPath, rinkGuide } from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { ProductIcon } from "../product-icon";
import { useProductTheme } from "../theme";
import { AllRinks } from "./all";
import { Alone } from "./alone";
import { Guide } from "./guide";
import { publicSheet } from "./navigation";
import { RinkSign } from "./plan/signs";

const FOOT = [
  ["Guides", "/docs/player/app"],
  ["Terms", "/terms"],
  ["Privacy", "/privacy"],
] as const;
const at = (path: string) => publicUrl(path, location.origin);

/** The guides as anyone may read them, without an account. */
export default function RinkPage() {
  useProductTheme("player", null);
  const id = guideId(location.pathname.split("/")[2]);
  const [params, update] = useState(() => new URLSearchParams(location.search));
  useEffect(() => {
    const restore = () => update(new URLSearchParams(location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const sheet = id && publicSheet(rinkGuide(id), params.get("sheet"));
  const foot = (
    <nav className="rinks-alone__foot" aria-label="More">
      {FOOT.map(([name, path]) => (
        <a key={name} href={at(path)}>
          {name}
        </a>
      ))}
    </nav>
  );
  return (
    <Alone
      bar={
        <>
          <a className="rinks-alone__logo" href={at("/docs/player/app")}>
            <ProductIcon app="player" alt="" width="32" height="32" />
            {APP_NAMES.player}
          </a>
          <nav className="rinks-alone__nav" aria-label="Rinks and account">
            {id && (
              <a href={at(publicRinkPath())}>
                <RinkSign name="map" />
                Rinks
              </a>
            )}
            <a href={at("/player")}>Sign in</a>
          </nav>
        </>
      }
    >
      {id ? (
        <Guide
          guide={rinkGuide(id)}
          initialSheet={sheet}
          foot={foot}
          browse={(next) => location.assign(at(publicRinkPath(next)))}
          navigation={{
            section: params.get("section") ?? undefined,
            topic: params.get("topic") ?? undefined,
            show(section, topic) {
              const url = new URL(
                at(publicRinkPath(id, sheet)),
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
        <AllRinks foot={foot} />
      )}
    </Alone>
  );
}
