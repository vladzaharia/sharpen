import { Button, Form, MultiSelect } from "@sharpen/ui";

const groups = [
  { value: "staff", label: "Coaches", disabled: true },
  { value: "captains", label: "Captains", keywords: ["Leads"] },
  { value: "skaters", label: "Skaters" },
  { value: "goalies", label: "Goalies", keywords: ["Netminders"] },
];

export default function InviteGroup() {
  return (
    <Form
      className="stack"
      aria-label="Clinic invite"
      onSubmit={(event) => event.preventDefault()}
    >
      <MultiSelect
        label="Recipients"
        name="invite"
        options={groups}
        defaultValue={["staff", "skaters"]}
      />
      <div className="actions">
        <Button type="reset">Reset invite</Button>
      </div>
    </Form>
  );
}
