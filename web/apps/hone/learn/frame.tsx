import type { ReactNode, RefObject } from "react";
import { Chips, Field, Options } from "../../../../packages/ui/src";
import type { Activity } from "../../../../src/training/practice";
import { PageBack } from "../../../shell/back";
import { DrillReel, DrillRuler, DrillStill } from "../film";
import { FilmStyles } from "../film/styles";
import focus from "../focus/focus.css?url";
import { validScene } from "../lesson/geometry";
import { iceStyle } from "../lesson/ice";
import { usePlayback } from "../lesson/playback";
import practice from "../practice/practice.css?url";
import { Band, type Head } from "../review/band";
import styles from "./coaching.css?url";
import learn from "./learn.css?url";

export const COACHING: Head = {
  id: "hone.coaching",
  title: "What to practice",
};
export const SKILL_PLAN: Head = { id: "hone.development", title: "Skill plan" };

/** One of these pages: the paint to its edges, and the page's own ground under it. */
export function Frame({
  root,
  head,
  name,
  fact,
  busy,
  onBack,
  children,
  below,
}: {
  root?: RefObject<HTMLDivElement | null>;
  head: Head;
  name?: ReactNode;
  fact?: ReactNode;
  busy: boolean;
  onBack: () => void;
  children: ReactNode;
  below?: ReactNode;
}) {
  return (
    <div
      ref={root}
      tabIndex={-1}
      className="hone-frame hone-film-focus hone-coach"
      style={iceStyle}
    >
      <FilmStyles href={practice} />
      <FilmStyles href={learn} />
      <FilmStyles href={focus} />
      <FilmStyles href={styles} />
      <PageBack onBack={onBack} disabled={busy} />
      <Band head={head} name={name} fact={fact} paint="plus">
        {children}
      </Band>
      {below}
    </div>
  );
}

export type Choice = { id: string; name: string };

/** Up to six stand open; a longer list opens from its field. */
export function Choose({
  label,
  options,
  value,
  busy,
  onPick,
}: {
  label: string;
  options: Choice[];
  value: string;
  busy: boolean;
  onPick: (id: string) => void;
}) {
  if (options.length > 6)
    return (
      <Field label={label}>
        <Options
          disabled={busy}
          options={options}
          value={value}
          onChange={(e) => onPick(e.currentTarget.value)}
        />
      </Field>
    );
  return (
    <Chips
      single
      label={label}
      options={options.map((o) => ({ value: o.id, label: o.name }))}
      value={[value]}
      onChange={([id]) => {
        if (!busy && id !== undefined && id !== value) onPick(id);
      }}
    />
  );
}

/** A drill that plays on its board. */
export function DrillPlay({ x }: { x: Activity }) {
  return (
    <div className="hone-coaching">
      {validScene(x.pair.show) ? <Drawn x={x} /> : <DrillStill drill={x} />}
    </div>
  );
}

function Drawn({ x }: { x: Activity }) {
  const scene = x.pair.show;
  const playback = usePlayback(scene, false);
  return (
    <>
      <DrillReel scene={scene} playback={playback} bleed plays />
      <DrillRuler scene={scene} playback={playback} label={x.title} bleed />
    </>
  );
}
