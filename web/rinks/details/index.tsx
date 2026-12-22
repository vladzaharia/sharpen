import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import {
  ActionLink,
  CheckboxGroup,
  Panel,
  Segmented,
} from "../../../packages/ui/src";
import type { RinkGuideId } from "../../../src/core/rink-guides";
import { facilities } from "./facilities";
import {
  type Detail,
  type GuideLink,
  ice,
  link,
  sno,
  type TravelMode,
} from "./guide";
import { type Activity, activities } from "./hockey";
import { travel } from "./travel";

type GuideProps = { id: RinkGuideId };

function Destination({
  action,
  primary,
}: {
  action: GuideLink;
  primary?: boolean;
}) {
  const external = action.href.startsWith("https:");
  return (
    <ActionLink
      href={action.href}
      variant={primary ? "primary" : "inline"}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
    >
      {action.label}
      {primary && <ArrowUpRight aria-hidden="true" size={17} />}
    </ActionLink>
  );
}

function Details({ rows }: { rows: readonly Detail[] }) {
  return (
    <dl className="rg-facts">
      {rows.map(([title, text, ...actions]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>
            {text}
            {actions.length > 0 && (
              <div className="rg-fact-links">
                {actions.map((action) => (
                  <Destination key={action.href} action={action} />
                ))}
              </div>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function atRink(id: RinkGuideId, { arrival, kind }: Activity): Detail[] {
  const rules =
    id === "iceplex"
      ? ice.rules
      : id === "kirkland" || id === "renton" || id === "snoqualmie"
        ? `${sno.rink}policies/`
        : undefined;
  const rows: Detail[] = [
    ["Check-in", arrival],
    kind === "skate"
      ? [
          "Before stepping on",
          "Fasten your skates, wear warm layers and gloves, and check the session rules for helmets.",
        ]
      : [
          "Locker rooms",
          "Use only your assigned space. Ask staff about separate changing arrangements. Keep cameras off in changing areas.",
        ],
  ];
  if (rules)
    rows.push([
      "Ice cuts",
      "Keep the boards clear and stay off the ice until staff close the resurfacer doors.",
      link("Rink rules", rules),
    ]);
  return rows;
}

type HockeyProps = GuideProps & {
  active?: boolean;
  selected?: string;
  select: (value: string) => void;
};
function ActivityGuide({ id, active = true, selected, select }: HockeyProps) {
  const options = activities[id];
  const [packed, setPacked] = useState<Record<string, string[]>>({});
  if (!active) return null;
  const activity = options.find((item) => item.kind === selected) ?? options[0];
  return (
    <div className="rg-details-stack">
      {options.length > 1 && (
        <Segmented
          label="Activity"
          hideLabel
          value={activity.kind}
          onValueChange={select}
          options={options.map(({ kind, title }) => ({
            value: kind,
            label: title,
          }))}
        />
      )}
      <div className="panel-grid">
        <Panel title={activity.summary}>
          <Details rows={activity.details} />
          <Destination action={activity.action} primary />
        </Panel>
        <div className="rg-details-stack">
          <Panel title="Pack your bag">
            <CheckboxGroup
              className="rg-packing"
              label="Pack your bag"
              hideLabel
              value={packed[activity.kind] ?? []}
              onValueChange={(items) =>
                setPacked((current) => ({
                  ...current,
                  [activity.kind]: items,
                }))
              }
              options={activity.bag.map((label) => ({ value: label, label }))}
            />
          </Panel>
          <Panel title="At the rink">
            <Details rows={atRink(id, activity)} />
          </Panel>
        </div>
      </div>
    </div>
  );
}

export function Hockey(props: HockeyProps) {
  return <ActivityGuide key={props.id} {...props} />;
}

export function Services({ id }: GuideProps) {
  const { gear, visit, help, access } = facilities[id];
  return (
    <div className="panel-grid rg-services">
      <div className="rg-details-stack">
        <Panel title="Skates and gear">
          <Details rows={gear} />
        </Panel>
        <Panel title="At the rink">
          <Details rows={visit} />
        </Panel>
      </div>
      <div className="rg-details-stack">
        <Panel title="Help at the rink">
          <Details rows={help} />
        </Panel>
        <Panel title="Accessibility">
          <Details rows={access} />
        </Panel>
      </div>
    </div>
  );
}

export function Hours({ id }: GuideProps) {
  return (
    <div className="rg-details-stack">
      <p className="rg-time">
        Pacific time · <time dateTime="2026-12">December 2026</time>
      </p>
      <Details rows={facilities[id].hours} />
    </div>
  );
}

export function Travel({ id, mode }: GuideProps & { mode: TravelMode }) {
  return <Details rows={travel[id][mode]} />;
}
