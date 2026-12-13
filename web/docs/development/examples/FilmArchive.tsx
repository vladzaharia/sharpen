import { DisplayValue, Field, Options, Prose, Truncate } from "@sharpen/ui";
import { useState } from "react";

const clips = [
  {
    id: "final",
    name: "League final",
    views: 124,
    title:
      "Late in the third, the second line turns a faceoff win in the defensive zone into a two-on-one",
    path: "film/harbor/league-finals/third-period/defensive-zone/faceoff/second-line/contre-attaque-côte\u0301.mp4",
  },
  {
    id: "semifinal",
    name: "Semifinal",
    views: 42,
    title: "A quick pass from the point sets up the overtime winner",
    path: "overtime.mp4",
  },
  {
    id: "practice",
    name: "Practice",
    views: 1,
    title: "Warmup",
    path: "side.mp4",
  },
];

export default function FilmArchive() {
  const [id, setId] = useState("final");
  const clip = clips.find((item) => item.id === id);
  return (
    <Prose>
      <div className="inline-form">
        <Field label="Clip">
          <Options
            value={id}
            options={clips}
            onChange={(event) => setId(event.target.value)}
          />
        </Field>
        {clip && (
          <output>
            <DisplayValue
              value={clip.views}
              unit={clip.views === 1 ? "view" : "views"}
            />
          </output>
        )}
      </div>
      {clip && (
        <>
          <Truncate label="Clip title">{clip.title}</Truncate>
          <Truncate label="File path" keepEnd={5}>
            {clip.path}
          </Truncate>
        </>
      )}
    </Prose>
  );
}
