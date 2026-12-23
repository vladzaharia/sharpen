import { Crest } from "../../../../packages/ui/src";

/** A team's crest at the size of its row. The name stands beside it. */
export function TeamMark({
  team,
  size,
}: {
  team: { name: string; logo_emoji_id?: string | null };
  size: number;
}) {
  return (
    <Crest
      team={{
        name: team.name,
        logoUrl: team.logo_emoji_id
          ? `/team-logos/${team.logo_emoji_id}.png`
          : null,
      }}
      size={size}
      decorative
    />
  );
}
