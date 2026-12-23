import { Button, SelectField } from "../../../packages/ui/src";
import type { PlayerIce } from "../../../src/player/views";
import { Task } from "../../shell/side";
import {
  anyIce,
  changeIceChoice,
  type IceChoice,
  type IceSearch,
  searchRinks,
} from "../device/ice-trips";
import { iceName } from "./ice-listings";

const ANY = "any";
const SOME = "some";

/** Which skates and which rinks Find ice shows. */
export function IceRefine({
  ice,
  filter,
  narrowed,
  change,
  close,
}: {
  ice: PlayerIce;
  filter: IceSearch;
  narrowed: boolean;
  change(next: IceSearch): void;
  close(): void;
}) {
  const rinks = searchRinks(ice, filter.choice);
  const kinds = [
    { value: "all", label: "Any session" },
    ...ice.types.map((kind) => ({
      value: kind as IceChoice,
      label: iceName(kind),
    })),
    ...(ice.types.includes("drop-in")
      ? [
          { value: "skater", label: `${iceName("drop-in")} · Skater` },
          { value: "goalie", label: `${iceName("drop-in")} · Goalie` },
        ]
      : []),
  ];
  const several = filter.rinks.length > 1;
  return (
    <Task
      title="Filters"
      onClose={close}
      footer={
        narrowed && (
          <Button
            size="big"
            wide
            onClick={() => change({ ...anyIce, day: filter.day })}
          >
            Clear filters
          </Button>
        )
      }
    >
      <div className="calendar-find-ice__refine">
        <SelectField
          label="Session"
          options={kinds}
          value={filter.choice}
          onValueChange={(choice) =>
            change(changeIceChoice(filter, ice, choice as IceChoice))
          }
        />
        <SelectField
          label="Rink"
          options={[
            { value: ANY, label: "Any rink" },
            ...(several
              ? [{ value: SOME, label: `${filter.rinks.length} rinks` }]
              : []),
            ...rinks.map(({ rinkId, name }) => ({
              value: rinkId,
              label: name,
            })),
          ]}
          value={several ? SOME : (filter.rinks[0] ?? ANY)}
          onValueChange={(id) => {
            if (id !== SOME)
              change({ ...filter, rinks: id === ANY ? [] : [id] });
          }}
        />
      </div>
    </Task>
  );
}
