import { useId, useState } from "react";
import { Button, Crest, Empty, SelectField } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { creditRate } from "../../../../src/credits/catalog";
import { clubCrest } from "../../../brand/crest";
import { plural } from "../../../team/format";
import { clubs, skatingOf } from "../review/model";
import type { Desk } from "./api";
import { available } from "./model";

export type Depth = "quick" | "medium" | "deep";

const levels = [
  {
    level: "quick",
    title: "Quick",
    rate: creditRate("quick"),
  },
  {
    level: "medium",
    title: "Basic",
    rate: creditRate("basic"),
  },
  {
    level: "deep",
    title: "Deep",
    rate: creditRate("deep"),
  },
] as const;

export function ScoutDepth({
  value,
  change,
  desk,
}: {
  value: Depth;
  change: (level: Depth) => void;
  desk: Desk;
}) {
  const says = useId();
  return (
    <fieldset className="hone-scout__depth" aria-describedby={says}>
      <legend className="sr-only">Scouting depth</legend>
      <Slab
        value={value}
        disabled={desk.busy}
        onChange={change}
        options={levels.map(({ level, title }) => ({
          value: level,
          label: title,
          disabled: level !== "quick" && !available(desk.options),
        }))}
      />
      <div id={says} className="hone-scout__says">
        {levels.map(({ level, rate }) => (
          <p key={level} data-off={level === value ? undefined : ""}>
            {rate}
          </p>
        ))}
      </div>
    </fieldset>
  );
}

export function SavedReports({
  desk,
  choose,
}: {
  desk: Desk;
  choose: (level: Depth) => void;
}) {
  const { data, busy, openReport } = desk;
  // By habits, or by how they skate alone. A club without figures has no report.
  const reports = clubs(data).filter((c) =>
    c.side
      ? c.side.findings.length
      : skatingOf(data, c.id)?.state === "figures",
  );
  const [selected, select] = useState<string>();
  const report = selected
    ? reports.find((s) => s.id === selected)
    : (reports.find((s) => s.id === data.next?.opponent) ?? reports[0]);
  if (!reports.length || !openReport)
    return (
      <div className="hv-form hone-scout">
        <Empty
          action={
            available(desk.options) && (
              <Button onClick={() => choose("medium")}>Choose games</Button>
            )
          }
        >
          No scouting reports yet
        </Empty>
      </div>
    );
  return (
    <>
      <div className="hv-form hone-scout">
        <SelectField
          label="Saved opponent"
          value={report?.id ?? ""}
          empty={report ? undefined : "Choose opponent"}
          disabled={busy}
          onValueChange={select}
          options={reports.map((s) => ({ value: s.id, label: s.name }))}
        />
      </div>
      {report && (
        <div className="hv-go">
          <div className="hone-scout__saved">
            <Crest
              team={clubCrest({ name: report.name })}
              size={96}
              decorative
            />
            {report.side && (
              <p>
                {plural(report.side.played, "game")} ·{" "}
                {plural(report.side.findings.length, "finding")}
              </p>
            )}
          </div>
          <Button
            variant="primary"
            size="big"
            disabled={busy}
            onClick={() => openReport(report.id)}
          >
            Open scouting report
          </Button>
        </div>
      )}
    </>
  );
}
