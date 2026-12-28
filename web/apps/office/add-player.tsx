import { UserRound } from "lucide-react";
import { type RefObject, useState } from "react";
import {
  Button,
  Fault,
  Field,
  Form,
  Segmented,
  SelectField,
  toast,
} from "../../../packages/ui/src";
import {
  ADD_ANYWAY,
  PLAYER_ADD,
  PLAYER_KIND_NAMES,
  PLAYER_NAME_LABEL,
  PLAYER_NAME_MAX,
} from "../../../src/copy";
import { Crest, clubCrest } from "../../brand";
import { ApiError } from "../../client";
import { useRosterDenial } from "../../office-roster";
import type { Leaving } from "../../shell/side";
import { useWrite } from "../../use-write";
import { OfficePane } from "./parts/office-pane";
import type { PlayersView as Players } from "./players-list";

const KINDS = Object.entries(PLAYER_KIND_NAMES).map(([value, label]) => ({
  value,
  label,
}));

/** Someone with no Discord account and no league record yet. */
export function AddPlayer({
  guild,
  csrf,
  teams,
  players,
  onPerson,
  selectedTeam,
  leaving,
  onClose,
}: {
  guild: string;
  csrf: string;
  teams: { id: string; name: string; logo_emoji_id?: string | null }[];
  /** Everybody on the list already: a name of theirs opens them instead. */
  players: Players["players"];
  onPerson: (player: Players["players"][number]) => void;
  selectedTeam?: string;
  leaving?: RefObject<Leaving | null>;
  onClose: () => void;
}) {
  const denied = useRosterDenial(guild, "team-players");
  const write = useWrite(guild, csrf, "team");
  const [team, setTeam] = useState(
    selectedTeam ?? (teams.length === 1 ? teams[0]?.id : "") ?? "",
  );
  const validTeam = teams.some((item) => item.id === team);
  const [name, setName] = useState("");
  const [jersey, setJersey] = useState("");
  const [kind, setKind] = useState("skater");
  const typed = name.trim().toLowerCase();
  const here = typed
    ? players.find((player) => player.name.trim().toLowerCase() === typed)
    : undefined;
  const error = write.error;
  const field = error instanceof ApiError ? error.field : undefined;
  const same = field === "force";
  const on = (at: string) => (error && field === at ? error.message : null);
  const change = (set: (value: string) => void) => (value: string) => {
    if (write.error) write.reset();
    set(value);
  };
  const send = (confirm: boolean) => {
    if (!validTeam || write.isPending || (confirm && !same)) return;
    write.mutate(
      { action: "player-create", teamId: team, name, jersey, kind, confirm },
      {
        onError: (failure) => {
          denied(failure);
        },
        onSuccess: (result) => {
          toast((result as { message?: string }).message || "Saved.");
          onClose();
        },
      },
    );
  };
  // The list as Games draws it: each team by its logo, or its letters.
  const marked = (item: (typeof teams)[number]) => (
    <span className="logo-name">
      <Crest
        team={clubCrest({
          name: item.name,
          logo: item.logo_emoji_id
            ? `/team-logos/${item.logo_emoji_id}.png`
            : null,
        })}
        size={22}
        decorative
      />
      {item.name}
    </span>
  );
  const options = teams.map((item) => ({
    value: item.id,
    label: item.name,
    content: marked(item),
  }));
  const choice = {
    label: "Team",
    value: validTeam ? team : "",
    disabled: write.isPending,
    onValueChange: change(setTeam),
    options,
    renderValue: (value: string) => {
      const picked = teams.find((item) => item.id === value);
      return picked ? marked(picked) : <span>Choose a team</span>;
    },
  };
  return (
    <OfficePane
      title={PLAYER_ADD}
      fact={teams.length === 1 && validTeam ? teams[0]?.name : undefined}
      busy={write.isPending}
      onClose={onClose}
      leaving={leaving}
      error={write.error}
      refusal={
        team && !validTeam
          ? "Team unavailable."
          : field !== "name" && field !== "jersey" && error?.message
      }
      footer={
        <Button
          type={same ? "button" : "submit"}
          form={same ? undefined : "add-player"}
          variant="primary"
          working={write.isPending}
          onClick={same ? () => send(true) : undefined}
        >
          {same ? ADD_ANYWAY : PLAYER_ADD}
        </Button>
      }
    >
      <Form
        id="add-player"
        inert={write.isPending}
        className="office-players__add"
        onSubmit={(event) => {
          event.preventDefault();
          send(false);
        }}
      >
        {(teams.length > 1 || !validTeam) && (
          <SelectField {...choice} empty="Choose a team" required />
        )}
        <div className="office-players__add-who" data-same={same || undefined}>
          <Field label={PLAYER_NAME_LABEL} error={on("name")}>
            <input
              name="name"
              value={name}
              maxLength={PLAYER_NAME_MAX}
              autoComplete="off"
              disabled={write.isPending}
              onChange={(event) => change(setName)(event.target.value)}
            />
          </Field>
          <Field label="Number" error={on("jersey")}>
            <input
              name="jersey"
              value={jersey}
              inputMode="numeric"
              maxLength={2}
              autoComplete="off"
              disabled={write.isPending}
              onChange={(event) => change(setJersey)(event.target.value)}
            />
          </Field>
        </div>
        {here && (
          <ul className="office-players__jobs">
            <Fault
              sign={<UserRound />}
              name={`${here.name} is already here`}
              action={<Button onClick={() => onPerson(here)}>Open</Button>}
            />
          </ul>
        )}
        <Segmented
          label="Plays"
          value={kind}
          disabled={write.isPending}
          onValueChange={change(setKind)}
          options={KINDS}
        />
      </Form>
    </OfficePane>
  );
}
