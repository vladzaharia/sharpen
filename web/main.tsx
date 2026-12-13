import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { AppPending } from "./apps/shell";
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
  if (!platform) resetTheme();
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
