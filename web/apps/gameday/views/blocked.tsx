import { BLOCKED_PEOPLE } from "../../../../src/copy";
import { BlockedPeople } from "../../../shell/account/block";
import type { ViewProps } from "../gameday";

export const title = BLOCKED_PEOPLE;

export default function Blocked({ guild }: ViewProps) {
  return <BlockedPeople guild={guild} />;
}
