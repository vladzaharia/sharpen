import { ArrowRight } from "lucide-react";
import { Button, Cost } from "../../packages/ui/src";
import type { States } from "./main";

export const states: States = {
  Spend: () => (
    <>
      <Cost
        price="6"
        left={
          <>
            19 <ArrowRight aria-label="to" /> 13 left
          </>
        }
      />
      <Button variant="primary">Analyze</Button>
    </>
  ),
  "Too long": () => (
    <Cost
      price="1,250"
      left="1,240 of this month's passes left after this one"
    />
  ),
};
