import { Link } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { useState } from "react";
import { encode } from "uqr";
import { CopyButton, QRCode } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import {
  KIT_SHEET,
  type KitKind,
  kitLabels,
  kitLink,
} from "../../../src/core/kit-tags";
import { publicUrl } from "../../../src/hosts";
import { playerPaths } from "../../routes";
import { Task } from "../../shell/side";
import { useWorkspace } from "../../workspace";

/** The code for the bag and the one for the rink, to print or to write on a tag. */
export function Tags({
  first = "bag",
  close,
}: {
  first?: KitKind;
  close: () => void;
}) {
  const { guild } = useWorkspace();
  const [kind, setKind] = useState<KitKind>(first);
  const link = kitLink(kind, location.origin);
  return (
    <Task
      title="Bag and rink tags"
      onClose={close}
      footer={
        <Link
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          to={playerPaths.schedule}
          search={{ guild, kit: kind }}
        >
          {kind === "bag" ? "Open checklist" : "See the rink"}
        </Link>
      }
    >
      <div className="device-trip-settings__tags">
        <Slab
          label="Tag"
          value={kind}
          options={[
            { value: "bag", label: kitLabels.bag },
            { value: "rink", label: kitLabels.rink },
          ]}
          onChange={setKind}
        />
        <figure key={kind}>
          <QRCode
            label={kitLabels[kind]}
            size={208}
            matrix={encode(link, { border: 0, ecc: "M" }).data}
          />
        </figure>
        <div>
          <CopyButton text={link}>Copy NFC link</CopyButton>
          <a
            className={buttonClass({ variant: "secondary" })}
            href={publicUrl(KIT_SHEET, location.origin)}
          >
            <Printer aria-hidden /> Print tags
          </a>
        </div>
      </div>
    </Task>
  );
}
