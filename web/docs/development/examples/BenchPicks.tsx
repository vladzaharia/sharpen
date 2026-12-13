import { Button, Form, GridList } from "@sharpen/ui";

export default function BenchPicks() {
  return (
    <Form
      className="stack"
      aria-label="Next shift"
      onSubmit={(event) => event.preventDefault()}
    >
      <GridList
        label="Skaters"
        multiple
        name="player"
        defaultValue={["0", "7"]}
        items={[
          { value: "0", label: "Jay Fox" },
          { value: "00", label: "Ana Lam" },
          { value: "7", label: "Kim Lee", disabled: true },
          { value: "18", label: "Theo Park" },
          { value: "23", label: "Mo Li" },
          { value: "34", label: "Al Dean" },
        ]}
      />
      <div className="actions">
        <Button type="reset">Reset shift</Button>
      </div>
    </Form>
  );
}
