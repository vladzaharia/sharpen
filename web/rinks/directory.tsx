import { ChevronRight } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { SearchField, Segmented } from "../../packages/ui/src";
import {
  publicRinkPath,
  RINK_GUIDES,
  type RinkGuideId,
  rinkGuide,
} from "../../src/core/rink-guides";
import { publicUrl } from "../../src/hosts";
import { Button } from "../ui";
import { media } from "./maps/model";

const region: [RinkGuideId, string, number, number, number][] = [
  ["angel", "Angel of the Winds", 14, 117, 298],
  ["everett", "Everett Community", 412, 117, 312],
  ["lynnwood", "Lynnwood", 357, 276, 267],
  ["olympicview", "Olympicview", 12, 361, 211],
  ["kirkland", "Kirkland", 482, 438, 227],
  ["iceplex", "Kraken Iceplex", 12, 530, 240],
  ["snoqualmie", "Snoqualmie", 477, 608, 271],
  ["renton", "Renton", 176, 755, 195],
  ["kent-valley", "Kent Valley", 16, 907, 238],
  ["showare", "ShoWare", 437, 912, 230],
];
const mapNames = new Map(
  region.map(([id, name]) => [
    id,
    id === "iceplex" ? `${name} (KCI)` : rinkGuide(id).name,
  ]),
);
const rinkLink = (id: RinkGuideId) =>
  publicUrl(publicRinkPath(id), location.origin);
type DirectoryProps = {
  active?: RinkGuideId;
  browse?: (id: RinkGuideId) => void;
};

function Venue({
  id,
  browse,
  ...props
}: Pick<DirectoryProps, "browse"> & {
  id: RinkGuideId;
} & Pick<
    ComponentProps<"a">,
    "children" | "aria-current" | "aria-label" | "style"
  >) {
  return browse ? (
    <button type="button" onClick={() => browse(id)} {...props} />
  ) : (
    <a href={rinkLink(id)} {...props} />
  );
}

function Region({ active, browse }: DirectoryProps) {
  return (
    <div className="rg-region">
      <div className="rg-city-map">
        <img width="800" height="1000" src={media("seattle.svg")} alt="" />
        {region.map(([id, name, x, y, width]) => (
          <Venue
            key={id}
            id={id}
            browse={browse}
            aria-label={mapNames.get(id)}
            aria-current={active === id ? "page" : undefined}
            style={{
              left: `${x / 8}%`,
              top: `${y / 10}%`,
              width: `${width / 8}%`,
            }}
          >
            {name}
          </Venue>
        ))}
      </div>
      <a
        className="rg-credit"
        href="https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.2025.html"
      >
        U.S. Census Bureau · TIGER/Line 2025
      </a>
    </div>
  );
}

export function Directory({ active, browse }: DirectoryProps) {
  const [view, setView] = useState("list");
  const [query, search] = useState("");
  const items = RINK_GUIDES.filter((g) =>
    [
      g.name,
      mapNames.get(g.id),
      g.id,
      g.address,
      ...g.sheets,
      g.id === "angel"
        ? "Everett · Hewitt at Oakes"
        : g.id === "everett"
          ? "Hewitt and Broadway"
          : "",
    ]
      .join(" ")
      .toLocaleLowerCase()
      .replaceAll("-", " ")
      .includes(query.trim().toLocaleLowerCase().replaceAll("-", " ")),
  );
  return (
    <div
      className="rg-directory"
      data-view={view}
      data-picker={active ? true : undefined}
    >
      <div className="rg-switch">
        <Segmented
          label="Browse rinks"
          hideLabel
          options={[
            { label: "List", value: "list" },
            { label: "Map", value: "map" },
          ]}
          value={view}
          onValueChange={setView}
        />
      </div>
      <div className="rg-directory-list">
        <SearchField
          label="Search rinks"
          hideLabel
          placeholder="Search rinks"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {items.length === 0 ? (
          <div className="rg-actions">
            No rinks found.
            <Button onClick={() => search("")}>Clear search</Button>
          </div>
        ) : (
          <nav className="rg-list" aria-label="Seattle rinks">
            {items.map((g) => (
              <Venue
                key={g.id}
                aria-current={g.id === active ? "page" : undefined}
                id={g.id}
                browse={browse}
              >
                <span>
                  <strong>{g.name}</strong>
                  <span>
                    {g.id === "angel"
                      ? "Hewitt & Oakes · Main Rink"
                      : g.id === "everett"
                        ? "Hewitt & Broadway · Community Rink"
                        : g.address}
                  </span>
                </span>
                <ChevronRight aria-hidden="true" size={17} />
              </Venue>
            ))}
          </nav>
        )}
      </div>
      <Region active={active} browse={browse} />
    </div>
  );
}
