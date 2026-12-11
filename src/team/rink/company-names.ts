import { PACKS, rinkKinds, rinkSource } from "../../stick-puck/packs";

/** What a rink company is called to people: the name of the first rink the packs list at it. */
export function companyNames(companies: string[]): Record<string, string> {
  const names: Record<string, string> = {};
  for (const pack of Object.values(PACKS))
    for (const rink of pack.rinks)
      for (const kind of rinkKinds(rink)) {
        const source = rinkSource(rink, kind);
        if (
          source?.adapter === "daysmart" &&
          companies.includes(source.company) &&
          !names[source.company]
        )
          names[source.company] = rink.name;
      }
  return names;
}
