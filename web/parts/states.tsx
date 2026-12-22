import {
  Button,
  Empty,
  Failure,
  InFlight,
  Notice,
  Pending,
} from "../../packages/ui/src";
import type { States } from "./main";

const nothing = () => {};

export const states: States = {
  Empty: () => <Empty>No games this week.</Empty>,
  "Empty with an action": () => (
    <Empty heading="Hollows" action={<Button>Add a hollow</Button>}>
      None yet.
    </Empty>
  ),
  Failure: () => (
    <Failure error={new Error("The lineup did not save.")} retry={nothing} />
  ),
  Loading: () => <Pending />,
  "In flight": () => <InFlight>Saving</InFlight>,
  Notices: () => (
    <>
      <Notice>The rink closes at 11 pm.</Notice>
      <Notice tone="success">Published.</Notice>
      <Notice tone="warning">Two players have not answered.</Notice>
      <Notice tone="error">The post failed.</Notice>
    </>
  ),
};
