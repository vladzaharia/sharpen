import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { nativeClient } from "../src/core/native-client";
import { AppPending } from "./apps/shell";
import { clockFeature } from "./brand/clock-feature";
import { queryClient } from "./query-client";
import { router } from "./router";
import { resetTheme } from "./theme";
import { ComponentProvider, ErrorBoundary, Pending } from "./ui";

/** Measure Dynamic Type independently of rem so updating the root never
 * changes the measurement. The default iOS body is 17 points. */
function followDynamicType() {
  const probe = document.createElement("span");
  probe.className = "ios-body-size";
  Object.assign(probe.style, {
    position: "fixed",
    inset: "0 auto auto 0",
    visibility: "hidden",
    inlineSize: "1em",
    font: CSS.supports("font", "-apple-system-body")
      ? "-apple-system-body"
      : "17px system-ui",
  });
  document.body.appendChild(probe);
  let previous = 17;
  const update = () => {
    const points = parseFloat(getComputedStyle(probe).fontSize);
    if (points === previous) return;
    previous = points;
    document.documentElement.style.fontSize = `${(points / 17) * 100}%`;
    // A live change can move the field being edited below the new footer.
    const active = document.activeElement;
    if (
      active?.matches(
        '.layer-body :is(textarea, input, select, [role="combobox"])',
      )
    )
      requestAnimationFrame(() => {
        if (active === document.activeElement)
          active.scrollIntoView({ block: "center", inline: "nearest" });
      });
  };
  update();
  new ResizeObserver(update).observe(probe);
}

const PlatformApp = lazy(async () => ({
  default: (await import("./platform")).PlatformApp,
}));
const platform =
  location.pathname === "/platform" ||
  location.pathname.startsWith("/platform/");
const root = document.getElementById("root");
if (root) {
  // One stroke for this document, independent of navigation and score updates.
  document.documentElement.style.setProperty(
    "--clock-feature",
    clockFeature(Math.random()),
  );
  if (!platform) resetTheme();
  const native = nativeClient(navigator.userAgent);
  if (native) document.documentElement.dataset.native = native.platform;
  if (native?.platform === "iOS") followDynamicType();
  // React inserts the first route sheet at the start of <head> unless it finds a precedence group.
  // Mark the boot links here because the production build combines them into a new link.
  for (const sheet of document.head.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet"]:not([data-precedence])',
  ))
    sheet.dataset.precedence = "foundation";
  createRoot(root).render(
    <ComponentProvider>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <Suspense
            fallback={
              platform ? <AppPending app="dashboard" /> : <Pending page />
            }
          >
            {platform ? <PlatformApp /> : <RouterProvider router={router} />}
          </Suspense>
        </ErrorBoundary>
      </QueryClientProvider>
    </ComponentProvider>,
  );
}
