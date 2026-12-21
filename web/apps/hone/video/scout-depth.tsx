import { useState } from "react";
import {
  Button,
  Empty,
  RadioGroup,
  SelectField,
} from "../../../../packages/ui/src";
import { creditRate } from "../../../../src/credits/catalog";
import { filmPlans } from "../../../../src/team/coaching/film-limits";
import { plural } from "../../../team/format";
import type { Desk } from "./api";
import { available } from "./model";

export type Depth = "quick" | "medium" | "deep";

const levels = [
  {
    level: "quick",
    title: "Quick",
    scope: `Saved reports · ${creditRate("quick")}`,
    points: [
      "Check what to tell your lines before puck drop.",
      "Use saved findings and clips. No new film.",
    ],
  },
  {
    level: "medium",
    title: "Basic",
    scope: `Up to ${filmPlans.medium.clips} clips · ${creditRate("basic")}`,
    points: [
      "Look for breakouts, zone entries and forechecks.",
      "See examples and ways to counter repeated plays.",
    ],
  },
  {
    level: "deep",
    title: "Deep",
    scope: `Up to ${filmPlans.deep.clips} clips · ${creditRate("deep")}`,
    points: [
      "Check more plays and movement away from the puck.",
      "Look for patterns across the games you choose.",
    ],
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
  return (
    <RadioGroup
      className="hv-compare"
      label="Scouting depth"
      value={value}
      disabled={desk.busy}
      onValueChange={(next) => {
        if (next === "quick" || next === "medium" || next === "deep")
          change(next);
      }}
      options={levels.map(({ level, title, scope, points }) => ({
        value: level,
        label: `${title}. ${scope}. ${points.join(" ")}`,
        disabled: level !== "quick" && !available(desk.options),
        content: (
          <span className="hv-plan" aria-hidden="true">
            <span className="hv-plan-title">
              <strong>{title}</strong>
              <span>{scope}</span>
            </span>
            <span className="hv-points">
              {points.map((point) => (
                <span key={point}>{point}</span>
              ))}
            </span>
          </span>
        ),
      }))}
    />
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
  const reports = data.evidence?.scouts.filter((s) => s.findings.length) ?? [];
  const [selected, select] = useState<string>();
  const report = selected
    ? reports.find((s) => s.id === selected)
    : (reports.find((s) => s.id === data.next?.opponent) ?? reports[0]);
  if (!reports.length || !openReport)
    return (
      <Empty
        action={
          available(desk.options) && (
            <Button onClick={() => choose("medium")}>Choose games</Button>
          )
        }
      >
        No scouting reports yet.
      </Empty>
    );
  return (
    <div className="hv-stack">
      <SelectField
        label="Saved opponent"
        value={report?.id ?? ""}
        empty={report ? undefined : "Choose opponent"}
        disabled={busy}
        onValueChange={select}
        options={reports.map((s) => ({ value: s.id, label: s.name }))}
      />
      {report && (
        <div className="hv-line">
          <span className="hv-meta">
            {plural(report.played, "game")} ·{" "}
            {plural(report.findings.length, "finding")}
          </span>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => openReport(report.id)}
          >
            Open scouting report
          </Button>
        </div>
      )}
    </div>
  );
}
