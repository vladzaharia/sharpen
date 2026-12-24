import { useSidePage } from "./sides";

/** The old address: the same list, beside the first page. */
export function BlockedPage() {
  return useSidePage((search) => ({ ...search, side: "blocked" }));
}
