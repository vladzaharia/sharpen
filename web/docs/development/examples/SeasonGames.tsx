import { Breadcrumbs, Button, Pagination, Popover } from "@sharpen/ui";
import { useId, useState } from "react";

const rounds = [
  ["Bears at Owls", "Hawks at Elk"],
  ["Owls at Hawks", "Elk at Bears"],
  ["Elk at Owls", "Hawks at Bears"],
  ["Owls at Bears", "Elk at Hawks"],
];

export default function SeasonGames() {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const season = useId();

  return (
    <div className="stack">
      <Breadcrumbs current={`Round ${page}`}>
        <a href={`#${season}`}>Winter league</a>
      </Breadcrumbs>
      <div role="status">
        {rounds[page - 1]?.map((game) => (
          <p key={game}>{game}</p>
        ))}
      </div>
      <div className="spread">
        <Pagination
          label="Rounds"
          page={page}
          pageCount={rounds.length}
          onPageChange={setPage}
        />
        <Popover
          label="Jump to round"
          trigger={<Button id={season}>All rounds</Button>}
          open={open}
          onOpenChange={setOpen}
        >
          {rounds.map(([first], index) => (
            <Button
              key={first}
              onClick={() => {
                setPage(index + 1);
                setOpen(false);
              }}
            >
              Round {index + 1}
            </Button>
          ))}
        </Popover>
      </div>
    </div>
  );
}
