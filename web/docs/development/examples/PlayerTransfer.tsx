import { Button, Form, TransferList } from "@sharpen/ui";

const players = [
  { value: "0", label: "Jay Fox" },
  { value: "00", label: "Ana Lam" },
  { value: "3", label: "Mo Park" },
  { value: "7", label: "Kim Lee", disabled: true },
];

export default function PlayerTransfer() {
  return (
    <Form
      className="stack"
      aria-label="Scrimmage"
      onSubmit={(event) => event.preventDefault()}
    >
      <TransferList
        label="Blue line"
        name="blue"
        options={players}
        sourceLabel="Available"
        targetLabel="On ice"
        addLabel="Send on"
        removeLabel="Call off"
        defaultValue={["7", "3"]}
      />
      <div className="actions">
        <Button type="reset">Reset line</Button>
      </div>
    </Form>
  );
}
