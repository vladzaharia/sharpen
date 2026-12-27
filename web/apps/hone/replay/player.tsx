import { type Heading, Room } from "./room";
import { type DeskProps, useDesk } from "./use-desk";

/** One film, and everything that can be done with it. */
export function Player({
  heading,
  unmarked,
  recorded,
  ...props
}: DeskProps & {
  heading?: Heading;
  /** The highlights did not come: asks for them again. */
  unmarked?: () => void;
  /** Its record is on the way. */
  recorded?: boolean;
}) {
  return (
    <Room
      desk={useDesk(props)}
      heading={heading}
      unmarked={unmarked}
      recorded={recorded}
    />
  );
}
