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
  Failure: () => <Failure error="The lineup did not save." retry={nothing} />,
  "Empty page": () => (
    <Empty poster action={<Button>Add a game</Button>}>
      No games yet
    </Empty>
  ),
  "Failed page": () => (
    <Failure poster error="Couldn’t load the hollows" retry={nothing} />
  ),
  "Failure above content": () => (
    <>
      <Failure
        error="Couldn't load your season."
        retry={nothing}
        since="5:20 PM"
      />
      <p>10 of 11 answered.</p>
    </>
  ),
  Loading: () => <Pending />,
  "Loading a page": () => <Pending page name="Calendar" />,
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
