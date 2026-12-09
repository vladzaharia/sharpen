import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ApiError } from "./client";
import { router } from "./router";
import { ComponentProvider, Pending } from "./ui";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, error) =>
        !(error instanceof ApiError && error.status < 500) && count < 1,
    },
  },
});

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <ComponentProvider>
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={<Pending />}>
          <RouterProvider router={router} />
        </Suspense>
      </QueryClientProvider>
    </ComponentProvider>,
  );
