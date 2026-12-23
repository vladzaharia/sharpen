import { Styles } from "../../../shell/styles";
import plus from "./plus.css?url";

/** The teal of Hone+, its paint, and the styles of one film part. */
export function FilmStyles({ href }: { href: string }) {
  return (
    <>
      <Styles href={plus} />
      <Styles href={href} />
    </>
  );
}
