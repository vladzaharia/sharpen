import { Checkbox, Masonry } from "@sharpen/ui";

const stations = [
  ["Skating", "Two laps and a stop at each line."],
  ["Passing", "Pairs, one puck."],
  [
    "Finishing",
    "Shoot low. Send the next skater to the far post for the rebound.",
  ],
  ["Corners", "Three pucks each side."],
  ["Draws", "Rotate centres after each faceoff."],
  ["Stretch", "One circle."],
] as const;

export default function PracticeNotes() {
  return (
    <Masonry label="Stations">
      {stations.map(([name, drill]) => (
        <div key={name}>
          <Checkbox label={name} />
          <p>{drill}</p>
        </div>
      ))}
    </Masonry>
  );
}
