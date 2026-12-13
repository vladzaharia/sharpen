import { Button, CheckTree, Form } from "@sharpen/ui";

const clubs = [
  {
    value: "north",
    label: "North",
    children: [
      { value: "ice", label: "Ice Owls" },
      { value: "barn", label: "Barn Owls" },
      { value: "fox", label: "Foxes", disabled: true },
    ],
  },
  {
    value: "south",
    label: "South",
    children: [
      { value: "snow", label: "Snow Owls" },
      { value: "huskies", label: "Huskies" },
    ],
  },
];

export default function ClubTree() {
  return (
    <Form
      aria-label="Tournament"
      className="stack"
      onSubmit={(event) => event.preventDefault()}
    >
      <CheckTree
        label="Draw"
        searchLabel="Find teams"
        allLabel="All matches"
        name="teams"
        options={clubs}
        defaultExpanded={["north"]}
        defaultValue={["ice", "fox", "huskies"]}
      />
      <div className="actions">
        <Button type="reset">Reset draw</Button>
      </div>
    </Form>
  );
}
