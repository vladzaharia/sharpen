import {
  Button,
  ConfirmDialog,
  Crest,
  DayBlock,
  FactsRow,
  Field,
  Form,
  Modal,
  Options,
  SegmentTime,
  SessionHero,
} from "@sharpen/ui";
import { MapPin } from "lucide-react";
import { useId, useState } from "react";

const club = { name: "Ice Owls" };
const choices = ["1/2 in", "5/8 in", "3/4 in"];

export default function SkateBooking() {
  const form = useId();
  const [hollow, setHollow] = useState("");
  const [open, setOpen] = useState<"reserve" | "cancel">();
  const close = () => setOpen(undefined);

  return (
    <div className="stack">
      <SessionHero
        title="Evening sharpening"
        heading="h3"
        compact
        when="6–8 PM PT"
      />
      <FactsRow
        leading={
          <>
            <Crest team={club} size={22} decorative />
            {club.name}
          </>
        }
        items={[{ icon: MapPin, text: "Iceplex · Rink 2" }]}
      />
      <div className="spread">
        <div className="actions">
          <DayBlock weekday="Feb" date={18} />
          <SegmentTime
            time="6:40 PM"
            size="compact"
            dateTime="2027-02-18T18:40:00-08:00"
          />
        </div>
        <div className="actions">
          <span role="status">
            {hollow ? `${hollow} hollow` : "1 slot left"}
          </span>
          <Button onClick={() => setOpen(hollow ? "cancel" : "reserve")}>
            {hollow ? "Cancel reservation" : "Reserve"}
          </Button>
        </div>
      </div>
      {open === "reserve" && (
        <Modal
          title="Reserve 6:40 PM"
          onClose={close}
          footer={
            <Button type="submit" form={form} variant="primary">
              Reserve slot
            </Button>
          }
        >
          <Form
            id={form}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              setHollow(String(data.get("hollow")));
              close();
            }}
          >
            <Field label="Hollow for your sharpener">
              <Options
                name="hollow"
                empty="Choose a hollow"
                required
                options={choices.map((name) => ({ id: name, name }))}
              />
            </Field>
          </Form>
        </Modal>
      )}
      {open === "cancel" && (
        <ConfirmDialog
          title="Cancel reservation?"
          tone="danger"
          cancel="Keep reservation"
          confirm="Cancel slot"
          onClose={close}
          onConfirm={() => {
            setHollow("");
            close();
          }}
        >
          Thu, Feb 18 · 6:40 PM · {hollow} hollow
        </ConfirmDialog>
      )}
    </div>
  );
}
