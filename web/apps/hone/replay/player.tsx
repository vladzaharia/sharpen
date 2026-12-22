import { type Heading, Room } from "./room";
import { type DeskProps, useDesk } from "./use-desk";

/** One film, and everything that can be done with it. */
export function Player({
  heading,
  ...props
}: DeskProps & { heading?: Heading }) {
  return <Room desk={useDesk(props)} heading={heading} />;
}
