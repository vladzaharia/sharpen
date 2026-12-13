import {
  DescriptionList,
  Field,
  FormatBytes,
  FormatDate,
  FormatNumber,
  Grid,
  Inline,
  KeyValue,
  LocaleProvider,
  type LocaleSettings,
  Options,
  RelativeTime,
  Stack,
  Switch,
  useLocale,
} from "@sharpen/ui";
import { useState } from "react";

const languages = [
  {
    id: "en-US",
    name: "English",
    game: "Game time",
    attendance: "Attendance",
    replay: "Replay",
  },
  {
    id: "fr-CA",
    name: "Français",
    game: "Début du match",
    attendance: "Spectateurs",
    replay: "Rediffusion",
  },
  {
    id: "ar-EG",
    name: "العربية",
    game: "وقت المباراة",
    attendance: "الحضور",
    replay: "الإعادة",
  },
];
const rinks = [
  { id: "America/Los_Angeles", name: "Los Angeles" },
  { id: "America/Toronto", name: "Toronto" },
  { id: "Africa/Cairo", name: "Cairo" },
];
const game = Date.parse("2027-01-16T05:00:00Z") / 1000;

function Details({ relative, binary }: { relative: boolean; binary: boolean }) {
  const location: LocaleSettings = useLocale();
  const text = languages.find((language) => language.id === location.locale);
  if (!text) return null;
  return (
    <DescriptionList>
      <KeyValue label={text.game}>
        {relative ? (
          <RelativeTime
            at={game}
            locale={location.locale}
            timeZone={location.timeZone}
          />
        ) : (
          <FormatDate at={game} />
        )}
      </KeyValue>
      <KeyValue label={text.attendance}>
        <FormatNumber value={12840} />
      </KeyValue>
      <KeyValue label={text.replay}>
        <FormatBytes value={258_400_000} binary={binary} />
      </KeyValue>
    </DescriptionList>
  );
}

export default function GameFormats() {
  const [locale, language] = useState("en-US");
  const [timeZone, zone] = useState("America/Los_Angeles");
  const [relative, showRelative] = useState(false);
  const [binary, showBinary] = useState(false);
  return (
    <Stack>
      <Grid min="12rem" columns={2}>
        <Field label="Language">
          <Options
            options={languages}
            value={locale}
            onChange={(event) => language(event.target.value)}
          />
        </Field>
        <Field label="Time zone">
          <Options
            options={rinks}
            value={timeZone}
            onChange={(event) => zone(event.target.value)}
          />
        </Field>
      </Grid>
      <Inline gap="md">
        <Switch
          label="Relative time"
          checked={relative}
          onCheckedChange={showRelative}
        />
        <Switch
          label="Binary units"
          checked={binary}
          onCheckedChange={showBinary}
        />
      </Inline>
      <LocaleProvider locale={locale} timeZone={timeZone}>
        <Details relative={relative} binary={binary} />
      </LocaleProvider>
    </Stack>
  );
}
