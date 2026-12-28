import { ListRow, RowList } from "../../../../packages/ui/src";
import { gameFocus } from "../learning";
import type { Surface } from "./model";

export function GameCues({
  surface,
  game,
}: {
  surface: Surface;
  game: string;
}) {
  const { data, staff, learn } = surface;
  if (!learn) return null;
  const rows = gameFocus(data, staff, game);
  if (!rows.length) return null;
  return (
    <RowList
      label="Practice cues"
      className="hone-prep__cues"
      cells={{ last: true }}
    >
      {rows.map(({ name, cue, detail, title }) => (
        <ListRow
          key={detail}
          name={
            <>
              <small>{name}</small> <b>{title}</b>
            </>
          }
          meta={cue}
          open={<button type="button" onClick={() => learn(detail)} />}
        />
      ))}
    </RowList>
  );
}
