import { Styles } from "../../shell/styles";
import entry from "./entry.css?url";
import plus from "./film/plus.css?url";
import hub from "./hub.css?url";
import mark from "./mark.css?url";

/** The menu, game footer and draft arrive with separate reads. Adding a
 * stylesheet on any of those responses would suspend the focused header. */
export function HoneStyles({ open }: { open: boolean }) {
  return (
    <>
      <link rel="stylesheet" href={mark} precedence="hone-mark" />
      <link rel="stylesheet" href={entry} precedence="hone-entry" />
      {open && <link rel="stylesheet" href={hub} precedence="hone-hub" />}
      {open && <Styles href={plus} />}
    </>
  );
}
