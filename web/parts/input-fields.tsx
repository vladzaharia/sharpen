import {
  Button,
  Form,
  InputGroup,
  NumberField,
  SearchField,
  TextArea,
  TextField,
} from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Text: () => (
    <Form className="stack">
      <TextField
        label="Email"
        type="email"
        autoComplete="email"
        enterKeyHint="next"
      />
      <TextField label="Phone" type="tel" autoComplete="tel" />
      <TextField
        label="Password"
        type="password"
        autoComplete="current-password"
        error="That password is not right."
      />
      <TextArea label="Message" grow defaultValue="Ice at 7." />
    </Form>
  ),
  Search: () => <SearchField label="Search players" defaultValue="Hollander" />,
  Number: () => (
    <NumberField label="Skaters" min={0} max={22} defaultValue={12} />
  ),
  "With an action": () => (
    <InputGroup label="Invite link" end={<Button>Copy</Button>}>
      <input readOnly value="sharpen.example/join/4481" />
    </InputGroup>
  ),
};
