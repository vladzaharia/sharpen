import { Plus } from "lucide-react";
import type { ComponentProps } from "react";
import { Action } from "./actions-row.js";
import { Button } from "./buttons.js";

type AddProps = Omit<ComponentProps<typeof Button>, "children"> & {
  /** "Add game": the word Add and the thing. */
  children: string;
};

/** The button that adds a thing to its list. It always has its plus. */
export const AddButton = ({ children, ...props }: AddProps) => (
  <Button {...props}>
    <Plus size={18} aria-hidden />
    <span className="ui-add__word">{children}</span>
  </Button>
);

type AddActionProps = Omit<
  Extract<ComponentProps<typeof Action>, { href?: undefined }>,
  "sign" | "children"
> & { children: string };

/** The same among the quiet actions. */
export const AddAction = (props: AddActionProps) => (
  <Action {...props} sign={<Plus aria-hidden />} />
);
