import { Slab } from "../../../../packages/ui/src/slab";
import { REVIEWS } from "../../../../src/copy";
import { FilmStyles } from "../film/styles";
import css from "./half.css?url";

/** What the film shows, and the drill for it. */
export type Half = "happened" | "todo";

const HALVES: { value: Half; label: string }[] = [
  { value: "happened", label: "What happened" },
  { value: "todo", label: "What to do" },
];

/** The two halves of one answer. It turns the answer over and leaves the page
 * where it is, so it is no switch of views: a page keeps that one for itself. */
export function HalfSwitch({
  value,
  disabled,
  onChange,
}: {
  value: Half;
  disabled?: boolean;
  onChange: (half: Half) => void;
}) {
  return (
    <>
      <FilmStyles href={css} />
      <Slab
        className="hone-half"
        label={REVIEWS}
        buttons
        disabled={disabled}
        value={value}
        options={HALVES}
        onChange={onChange}
      />
    </>
  );
}
