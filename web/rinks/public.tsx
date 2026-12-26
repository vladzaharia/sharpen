import { useEffect, useState } from "react";
import { guideId, publicRinkPath, rinkGuide } from "../../src/core/rink-guides";
import { internalPath, publicUrl } from "../../src/hosts";
import { useProductTheme } from "../theme";
import { AllRinks } from "./all";
import { Alone } from "./alone";
import { Bar, Foot } from "./bar";
import { Guide } from "./guide";
import { placeAsked, placePath, publicSheet } from "./navigation";

const at = (path: string) => publicUrl(path, location.origin);

/** The guides as anyone may read them, without an account. */
export default function RinkPage() {
  useProductTheme("launcher", null);
  const id = guideId(internalPath(new URL(location.href)).split("/")[2]);
  const [params, update] = useState(() => new URLSearchParams(location.search));
  useEffect(() => {
    const restore = () => update(new URLSearchParams(location.search));
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const sheet = id && publicSheet(rinkGuide(id), params.get("sheet"));
  return (
    <Alone bar={<Bar here={id ? "true" : "page"} />}>
      {id ? (
        <Guide
          guide={rinkGuide(id)}
          initialSheet={sheet}
          ownGame={at("/apps/player")}
          foot={<Foot />}
          browse={(next) => location.assign(at(publicRinkPath(next)))}
          navigation={{
            section: params.get("section") ?? undefined,
            topic: params.get("topic") ?? undefined,
            place: placeAsked(params),
            show(section, topic) {
              // A sheet opens over the chosen place, and closes on it.
              const over = section === "hockey" || section === "services";
              const place =
                over && placeAsked(new URLSearchParams(location.search));
              const url = new URL(
                at(
                  place
                    ? placePath(id, sheet, place)
                    : publicRinkPath(id, sheet),
                ),
                location.origin,
              );
              if (section !== "map") url.searchParams.set("section", section);
              if (topic) url.searchParams.set("topic", topic);
              if (url.href === location.href) return;
              // A sheet counts its entries, so closing it goes back over them.
              const rinksSheet = over
                ? (history.state?.rinksSheet ?? 0) + 1
                : 0;
              history.pushState(rinksSheet ? { rinksSheet } : null, "", url);
              update(url.searchParams);
            },
            close() {
              const depth = history.state?.rinksSheet;
              if (depth) return history.go(-depth);
              const url = new URL(location.href);
              url.searchParams.delete("section");
              url.searchParams.delete("topic");
              history.replaceState(null, "", url);
              update(url.searchParams);
            },
            choose(place) {
              const now = new URL(location.href);
              const over = now.searchParams.has("section");
              const chosen = placeAsked(now.searchParams) !== undefined;
              if (!place) {
                if (!chosen) return;
                if (history.state?.rinksPlace) return history.back();
              }
              const url = new URL(
                at(
                  place
                    ? placePath(id, sheet, place)
                    : publicRinkPath(id, sheet),
                ),
                location.origin,
              );
              if (url.href === now.href) return;
              // From place to place is one step, so Back closes it at once.
              if (chosen && !over)
                history.replaceState(place ? history.state : null, "", url);
              else
                history.pushState(over ? null : { rinksPlace: true }, "", url);
              update(url.searchParams);
            },
          }}
        />
      ) : (
        <AllRinks foot={<Foot />} />
      )}
    </Alone>
  );
}
