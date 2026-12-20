import type { Evidence } from "../coaching/evidence";
import { groupFindings } from "../coaching/reads";
import type { Finding, Metric } from "../coaching/topics";
import type { UnitReview } from "./unit-review";

// A valid historical count can outlive the clip or the visible history.
// Keep each link inside the same current projection as the film viewer.
function hasExample(
  rows: Finding[] | undefined,
  key: Metric,
  game: string,
  id: string,
) {
  return rows?.some(
    (row) =>
      row.key === key &&
      row.games.some(
        (g) => !g.session && g.id === game && g.clips.some((c) => c.id === id),
      ),
  );
}

export function reviewLinks(read: () => Evidence) {
  let report: Evidence | undefined;
  const current = () => (report ??= read());
  let grouped: Finding[] | undefined;
  const issued = () => (grouped ??= groupFindings(current()));
  function unit(row: UnitReview): UnitReview {
    const { example, contrast, ...facts } = row;
    const details: UnitReview = facts;
    if (example && hasExample(issued(), row.key, example.game, example.clip))
      details.example = example;
    if (contrast && hasExample(issued(), row.key, contrast.game, contrast.clip))
      details.contrast = contrast;
    return details;
  }
  return unit;
}
