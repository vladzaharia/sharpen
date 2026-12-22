import type { ComponentProps } from "react";
import { interfaceMarkPath, type Product } from "../src/core/app-names";
import { useInterfaceMark } from "./theme";

export function ProductIcon({
  app,
  alt,
  night,
  ...props
}: Omit<ComponentProps<"img">, "src"> & {
  app?: Product;
  alt: string;
  /** On black, whatever the theme. */
  night?: boolean;
}) {
  const src = useInterfaceMark(app);
  return (
    <img
      {...props}
      src={night ? interfaceMarkPath(app, "snow") : src}
      alt={alt}
    />
  );
}
