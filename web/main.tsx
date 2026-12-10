import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ApiError } from "./client";
import { router } from "./router";
import { ComponentProvider, ErrorBoundary, Pending } from "./ui";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, error) =>
        !(error instanceof ApiError && error.status < 500) && count < 1,
    },
  },
});

const PlatformApp = lazy(async () => ({
  default: (await import("./platform")).PlatformApp,
}));
const platform =
  location.pathname === "/platform" ||
  location.pathname.startsWith("/platform/");
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <ComponentProvider>
      <QueryClientProvider client={queryClient}>
        <ErrorBoundary>
          <Suspense fallback={<Pending page />}>
            {platform ? <PlatformApp /> : <RouterProvider router={router} />}
          </Suspense>
        </ErrorBoundary>
      </QueryClientProvider>
    </ComponentProvider>,
  );
