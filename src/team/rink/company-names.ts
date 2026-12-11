import { PACKS, rinkKinds, rinkSource } from "../../stick-puck/packs";
import type { Pack } from "../../stick-puck/types";

/** The DaySmart companies a pack lists: where a team's rink schedule can be found. */
export const packCompanies = (pack: Pack): string[] => {
  const found = new Set<string>();
  for (const rink of pack.rinks)
    for (const kind of rinkKinds(rink)) {
      const source = rinkSource(rink, kind);
      if (source?.adapter === "daysmart") found.add(source.company);
    }
  return [...found];
};

/** What people call each company, from its pack. A company no pack names is left out. */
export function companyNames(companies: string[]): Record<string, string> {
  const names: Record<string, string> = {};
  for (const pack of Object.values(PACKS))
    for (const company of packCompanies(pack)) {
      const name = pack.companies?.[company];
      if (name && companies.includes(company)) names[company] = name;
    }
  return names;
}
