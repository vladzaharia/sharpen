import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  Pending,
  SelectField,
} from "../../../../packages/ui/src";
import type { OpposedTeam } from "../../../../src/team/coaching/leave-out";
import { get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { day } from "./days";
import { once } from "./parts";

type Read = { csrf: string; teams: OpposedTeam[] };

/** Somebody of the other team, left out of one game's film by their number. */
export function LeaveOpponent({
  guild,
  close,
}: {
  guild: string;
  close: () => void;
}) {
  const path = `/api/platform/servers/${guild}/forget-other`;
  const client = useQueryClient();
  const form = useId();
  const [teamId, setTeamId] = useState("");
  const [gameId, setGameId] = useState("");
  const [number, setNumber] = useState("");
  const [asked, setAsked] = useState(false);
  const [typed, setTyped] = useState("");
  const read = useQuery({
    ...once,
    queryKey: ["leave-opponent", guild],
    queryFn: ({ signal }) => get<Read>(path, { signal }),
  });
  const write = useMutation({
    gcTime: 0,
    mutationFn: ({ csrf, ...body }: Record<string, string | number>) =>
      post(path, "", String(csrf), body),
    onSuccess: () => {
      setAsked(false);
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
    },
    onError: async (error) => {
      if (!accessRefused(error)) return;
      close();
      await client.resetQueries({ queryKey: ["platform", "server", guild] });
    },
  });
  const teams = read.data?.teams ?? [];
  const team =
    teams.length === 1 ? teams[0] : teams.find((t) => t.id === teamId);
  const game = team?.games.find((g) => g.id === gameId);
  const matches = typed.trim() === String(Number(number));
  const edit = (set: (value: string) => void) => (value: string) => {
    write.reset();
    set(value);
  };
  return (
    <>
      <Task
        links
        title="Leave an opponent out"
        onClose={close}
        busy={write.isPending}
        unsaved={false}
        footer={
          teams.length > 0 ? (
            <Button
              variant="danger"
              type="submit"
              form={form}
              disabled={write.isPending}
            >
              Leave out
            </Button>
          ) : undefined
        }
      >
        <PrivateRead query={read} what="games">
          {({ teams }) =>
            teams.length === 0 ? (
              <Empty>No scheduled games</Empty>
            ) : (
              <Form
                id={form}
                className="office-platform platform-pane"
                onSubmit={(event) => {
                  event.preventDefault();
                  write.reset();
                  setTyped("");
                  setAsked(true);
                }}
              >
                {teams.length > 1 && (
                  <SelectField
                    label="Team"
                    required
                    empty="Choose a team"
                    value={teamId}
                    options={teams.map((t) => ({
                      value: t.id,
                      label: t.name,
                    }))}
                    onValueChange={(id) => {
                      edit(setTeamId)(id);
                      setGameId("");
                    }}
                  />
                )}
                <SelectField
                  label="Game"
                  required
                  empty="Choose a game"
                  value={gameId}
                  options={(team?.games ?? []).map((g) => ({
                    value: g.id,
                    label: [day(g.startsAt * 1000), g.opponent]
                      .filter(Boolean)
                      .join(" · "),
                  }))}
                  onValueChange={edit(setGameId)}
                />
                <Field label="Sweater number">
                  <input
                    type="number"
                    inputMode="numeric"
                    required
                    min={0}
                    max={99}
                    step={1}
                    value={number}
                    onChange={(event) => edit(setNumber)(event.target.value)}
                  />
                </Field>
                {write.isSuccess && <output>Left out</output>}
              </Form>
            )
          }
        </PrivateRead>
      </Task>
      {asked && team && game && (
        <ConfirmDialog
          title={`Leave number ${Number(number)} out?`}
          confirm="Leave out"
          tone="danger"
          busy={write.isPending}
          disabled={!matches}
          error={write.error}
          onConfirm={() => {
            if (matches && read.data)
              write.mutate({
                csrf: read.data.csrf,
                teamId: team.id,
                game: game.id,
                number: Number(number),
                typed: typed.trim(),
              });
          }}
          onClose={() => setAsked(false)}
        >
          <p>
            This can’t be undone. While the game’s colors are not set, the
            team’s own {Number(number)} is hidden too.
          </p>
          <Field label="Their number">
            <input
              value={typed}
              inputMode="numeric"
              autoComplete="off"
              disabled={write.isPending}
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
          {write.isPending && <Pending />}
        </ConfirmDialog>
      )}
    </>
  );
}
