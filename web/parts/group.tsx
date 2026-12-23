import { Band, Button, Group, Page } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Page: () => (
    <Page>
      <Group name="This week" action={<Button>All games</Button>}>
        <p>Northshore, tonight at 9:30 PM.</p>
      </Group>
      <Group name="Suspended" fact="1 game left">
        <p>Hooking.</p>
      </Group>
      <Group name="Sessions" none="No sessions this week." />
    </Page>
  ),
  "Empty with an action": () => (
    <Group
      name="Hollows"
      none={
        <>
          <span>No hollows</span>
          <Button>Add a hollow</Button>
        </>
      }
    />
  ),
  "Too long": () => (
    <Group
      name="Games the league has not given a time yet"
      fact="12"
      action={<Button>Add from a file</Button>}
    />
  ),
  "Low band over a page": () => (
    <>
      <Band low heading="h2" paint="accent" name="Season" />
      <Page wide>
        <Group heading="h3" name="Results" none="No games played." />
      </Page>
    </>
  ),
};
