import { Bookmark } from "lucide-react";
import { Action } from "../../../packages/ui/src";

/** Keeping a drill or an exercise, said the same way for both. */
export const SaveAction = ({
  saved,
  disabled,
  onClick,
}: {
  saved: boolean;
  disabled?: boolean;
  onClick: () => void;
}) => (
  <Action
    sign={<Bookmark fill={saved ? "currentColor" : "none"} />}
    aria-pressed={saved}
    disabled={disabled}
    onClick={onClick}
  >
    {saved ? "Saved" : "Save"}
  </Action>
);
