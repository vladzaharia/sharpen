import {
  Button,
  SearchField,
  Toolbar,
  ToolbarItem,
} from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Tools: () => (
    <Toolbar label="Players">
      <SearchField label="Find a player" />
      <ToolbarItem>
        <Button>Active</Button>
      </ToolbarItem>
      <ToolbarItem>
        <Button>Archived</Button>
      </ToolbarItem>
      <ToolbarItem>
        <Button variant="primary">Add</Button>
      </ToolbarItem>
    </Toolbar>
  ),
};
