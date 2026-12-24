import { scheduleRinkGuide } from "../../../../src/core/rink-guides";
import {
  defaultFollow,
  followedRinks,
  packOf,
} from "../../../../src/stick-puck/packs/index";
import { REGION, rinkPoint } from "../../../rinks/words";
import type { PageData } from "../../../settings/data";
import { ownOf } from "../../../settings/data";
import { CHOICES } from "../../../settings/fields";
import type { Picture } from "./beside";
import { type AreaRink, areaRinks } from "./reads";

type Options = Parameters<typeof areaRinks>[0];
const list = (value: unknown) =>
  Array.isArray(value) ? value.map(String) : [];

/**
 * The rinks the form chooses, on the map or by region. It stands for a server that has an area;
 * another area in the form shows the rinks that a save would choose there.
 */
export function areaPicture(
  data: PageData,
  values: Record<string, unknown>,
): Picture | undefined {
  const own = ownOf(data)["ice-times"];
  const stored = typeof own?.area === "string" ? own.area : "";
  if (!stored) return;
  const draft = String(values.area ?? stored);
  const moved = draft !== stored && packOf(draft);
  const area = moved ? draft : stored;
  const rinks = moved
    ? packRinks(moved)
    : areaRinks(
        (own?.followChoices ?? []) as Options,
        draft ? list(values.follow ?? own?.follow) : [],
      );
  const pins = rinks.flatMap(({ id, on }) => {
    const guide = scheduleRinkGuide(id)?.id;
    const point = guide && rinkPoint(guide);
    const pin = REGION.wide.pins.find((one) => one.id === guide);
    return point && pin ? [{ pin, point, on }] : [];
  });
  const regions = byRegion(rinks);
  if (!pins.length && !regions.length) return;
  return {
    title: CHOICES.area?.[area] ?? "Rinks",
    body: pins.length ? <Chart pins={pins} /> : <Regions regions={regions} />,
    last: true,
  };
}

function packRinks(pack: NonNullable<ReturnType<typeof packOf>>): AreaRink[] {
  const followed = followedRinks(pack, { follow: defaultFollow(pack) });
  const regions = "regions" in pack ? pack.regions : [];
  return pack.rinks.map((rink) => ({
    id: rink.id,
    region: regions?.find(({ id }) => id === rink.region)?.name,
    on: followed.some(({ id }) => id === rink.id),
  }));
}

function byRegion(rinks: AreaRink[]) {
  const regions = new Map<string, AreaRink[]>();
  for (const rink of rinks)
    if (rink.region)
      regions.set(rink.region, [...(regions.get(rink.region) ?? []), rink]);
  return [...regions];
}

/** The checked boxes beside it say the same in words. */
function Chart({
  pins,
}: {
  pins: {
    pin: (typeof REGION.wide.pins)[number];
    point: [number, number];
    on: boolean;
  }[];
}) {
  const { image, width, height } = REGION.wide;
  // The chosen names lie over the others.
  const drawn = [...pins].sort((a, b) => Number(a.on) - Number(b.on));
  return (
    <div className="office-area-map">
      <svg viewBox="20 70 760 880" aria-hidden="true" focusable="false">
        <image
          href={image}
          width={width}
          height={height}
          preserveAspectRatio="xMidYMid slice"
        />
        {drawn.map(({ pin, point: [x, y], on }) => {
          const wide = pin.text.length * 14.4 + 26;
          const left = pin.anchor === "end" ? x - 22 - wide : x + 22;
          return (
            <g key={pin.id} data-on={on || undefined}>
              <rect x={left} y={y - 23} width={wide} height={46} rx={6} />
              <text x={left + wide / 2} y={y + 10} textAnchor="middle">
                {pin.text}
              </text>
              <circle cx={x} cy={y} r={11} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function Regions({ regions }: { regions: [string, AreaRink[]][] }) {
  return (
    <ul className="office-area-map office-area-map__regions">
      {regions.map(([name, rinks]) => {
        const chosen = rinks.filter(({ on }) => on).length;
        return (
          <li key={name} data-on={chosen > 0 || undefined}>
            <b>{name}</b>
            <span>{chosen ? `${chosen} of ${rinks.length}` : "None"}</span>
            <span className="office-area-map__dots" aria-hidden="true">
              {rinks.map(({ id, on }) => (
                <i key={id} data-on={on || undefined} />
              ))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
