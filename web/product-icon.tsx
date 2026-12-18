import type { ComponentProps } from "react";
import type { Product } from "../src/core/app-names";
import { useProductIcon } from "./theme";

export function ProductIcon({
  app,
  alt,
  ...props
}: Omit<ComponentProps<"img">, "src"> & { app?: Product; alt: string }) {
  const src = useProductIcon(app);
  return <img {...props} src={src} alt={alt} />;
}
