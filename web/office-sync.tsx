import type { syncOverview } from "./office-home";

type Source = ReturnType<typeof syncOverview>["sources"][number];

export function priority(a: Source, b: Source) {
  const order = (source: Source) => {
    switch (source.status) {
      case "Failed":
        return 0;
      case "Unavailable":
        return 1;
      case "Retrying":
        return 2;
      default:
        return 3;
    }
  };
  return order(a) - order(b) || (b.latest?.at ?? 0) - (a.latest?.at ?? 0);
}
