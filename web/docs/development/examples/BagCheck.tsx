import {
  type BrowserEnvironment,
  Button,
  Checkbox,
  ClientOnly,
  EnvironmentProvider,
  Grid,
  Inline,
  Stack,
  useContainerQuery,
  useEnvironment,
  useMediaQuery,
} from "@sharpen/ui";
import { useState } from "react";

const gear = ["Skates", "Gloves", "Helmet", "Sticks", "Jersey", "Water bottle"];

function MissingItem({ done }: { done: boolean }) {
  const scope: BrowserEnvironment | null = useEnvironment();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)", true);
  function find() {
    const target = scope?.root.querySelector<HTMLInputElement>(
      'input[type="checkbox"]:not(:checked)',
    );
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({
      block: "nearest",
      behavior: reduced ? "instant" : "smooth",
    });
  }
  return (
    <Button onClick={find} disabled={done}>
      Find missing
    </Button>
  );
}

function Equipment() {
  const [ref, wide] = useContainerQuery(480);
  const [packed, save] = useState(["Helmet"]);
  const count = packed.length;
  return (
    <Stack ref={ref}>
      <Grid columns={wide ? 2 : 1}>
        {gear.map((item) => (
          <Checkbox
            key={item}
            label={item}
            checked={packed.includes(item)}
            onCheckedChange={(checked) =>
              save((current) =>
                checked
                  ? [...current, item]
                  : current.filter((name) => name !== item),
              )
            }
          />
        ))}
      </Grid>
      <Inline justify="space-between">
        <span role="status">
          {count} of {gear.length} packed
        </span>
        <ClientOnly fallback={<Button disabled>Find missing</Button>}>
          {() => <MissingItem done={count === gear.length} />}
        </ClientOnly>
      </Inline>
    </Stack>
  );
}

export default function BagCheck() {
  const [root, mount] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={mount}>
      <EnvironmentProvider root={root}>
        <Equipment />
      </EnvironmentProvider>
    </div>
  );
}
