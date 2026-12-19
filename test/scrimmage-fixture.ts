import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";

export function scrimmageFixture(date: string): ScrimmageReport {
  const startsAt = Date.parse(`${date}T17:00:00-08:00`) / 1000;
  return {
    date,
    startsAt,
    endsAt: startsAt + 430,
    rink: "Practice ice",
    opponent: "Visitors",
    offensive: 37,
    goals: [{ at: 30, forTeam: true }],
    video: {
      follow: { id: "test-video1", start: 12 },
      rink: { id: "test-video2", start: 20 },
    },
    skaters: [0, 8].map((number) => ({
      number,
      role: "skater",
      url: `https://skyblue-hockey.pages.dev/${date}/${number}/`,
      goalsFor: 1,
      goalsAgainst: 0,
      offensive: 24,
      neutral: 22,
      defensive: 54,
      seconds: 207,
      longest: 119,
      shifts: 2,
      shiftSeconds: [119, 88],
      shiftStarts: [0, 210],
      located: 92,
      partners: [{ number: 8 - number, seconds: 191 }],
    })),
  };
}
