import type { Team } from "../../../src/profiles";
import { TEAM_EDIT_REMOVED } from "../../../src/team-edit";
import type { Teams } from "../../client";
import { Task } from "../../shell/side";
import {
  AcceptDialog,
  type Suggestion,
  suggestionText,
} from "../../team-links";
import { Empty, toast } from "../../ui";
import { Suggestions } from "./suggestions";
import { TeamChannel, TeamRoles } from "./team-discord";
import { TeamForm } from "./team-form";
import { linkOf, type TeamDialogKind } from "./teams-data";

export type Open = TeamDialogKind | { kind: "edit"; team?: Team };

/** What stands over or beside the list: the form, or a choice of roles or a channel. */
export function TeamDialog({
  data,
  dialog,
  retry,
  accepting = false,
  acceptEach,
  onClose,
  onDeleted,
}: {
  data: Teams;
  dialog: Open;
  retry: () => void;
  accepting?: boolean;
  acceptEach?(
    items: Suggestion[],
    text: (item: Suggestion) => string,
  ): Promise<void>;
  onClose(): void;
  onDeleted?(): void;
}) {
  if (dialog.kind === "edit")
    return (
      <TeamForm
        team={dialog.team}
        data={data}
        onClose={onClose}
        onSaved={(message, removed) => {
          toast(message);
          if (removed && onDeleted) onDeleted();
          else onClose();
        }}
      />
    );
  if (dialog.kind === "suggestions")
    return acceptEach ? (
      <Suggestions
        data={data}
        accepting={accepting}
        acceptEach={acceptEach}
        onClose={onClose}
      />
    ) : null;
  if (dialog.kind === "accept")
    return (
      <AcceptDialog
        data={data}
        items={dialog.items}
        individual={
          acceptEach && {
            name: dialog.team.name,
            busy: accepting,
            save: () =>
              acceptEach(dialog.items, (item) => suggestionText(data, item)),
          }
        }
        onClose={onClose}
      />
    );
  const team = data.teams.find((item) => item.id === dialog.team.id);
  if (!team)
    return (
      <Task title="Team unavailable" onClose={onClose}>
        <Empty>{TEAM_EDIT_REMOVED}</Empty>
      </Task>
    );
  const props = {
    data,
    team,
    link: linkOf(data, team),
    preselect: dialog.preselect,
    onClose,
  };
  return dialog.kind === "roles" ? (
    <TeamRoles {...props} />
  ) : (
    <TeamChannel {...props} retry={retry} />
  );
}
