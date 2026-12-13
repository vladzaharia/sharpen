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
