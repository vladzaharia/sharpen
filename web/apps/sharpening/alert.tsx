import { type ComponentProps, useEffect, useState } from "react";

/** A line that is read out. It stands empty before it is filled, or nothing is said. */
export function Alert({ children, ...props }: ComponentProps<"div">) {
  const [standing, setStanding] = useState(false);
  useEffect(() => setStanding(true), []);
  return (
    <div role="alert" {...props}>
      {standing && children}
    </div>
  );
}
