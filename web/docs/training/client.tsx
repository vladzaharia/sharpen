import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ComponentProvider } from "../../../packages/ui/src";
import { stopPlayback } from "../../apps/hone/lesson";
import { Browse } from "./browse";
import { Drill } from "./drill";
import { bookmark, defaults, resolveDrill } from "./library";

function Training() {
  const [filters, change] = useState(defaults);
  const [choice, open] = useState(() => resolveDrill(location.hash));
  const current = choice?.x.id;
  const previous = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    function follow() {
      stopPlayback();
      open(resolveDrill(location.hash));
    }
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  useLayoutEffect(() => {
    if (current) {
      document.getElementById("drill-title")?.focus({ preventScroll: true });
      document.getElementById("training")?.scrollIntoView();
    } else if (previous.current) {
      const row =
        document.getElementById(previous.current) ??
        document.getElementById("main");
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "center" });
    }
    previous.current = current;
  }, [current]);

  return choice ? (
    <Drill
      choice={choice}
      origin={location.origin}
      choose={(x) => {
        stopPlayback();
        history.replaceState(history.state, "", bookmark(x));
        open({ i: choice.i, x });
      }}
    />
  ) : (
    <Browse filters={filters} change={change} />
  );
}

const root = document.getElementById("training");
if (root)
  createRoot(root).render(
    <ComponentProvider>
      <Training />
    </ComponentProvider>,
  );
