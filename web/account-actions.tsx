import { UserRoundX } from "lucide-react";
import { ListRow } from "../packages/ui/src";
import { DELETE_ACCOUNT } from "../src/core/app-head";
import { appHref } from "./client";

export const DeleteAccount = () => (
  <ListRow
    name="Delete account"
    lead={<UserRoundX size={21} aria-hidden />}
    open={<a href={appHref(DELETE_ACCOUNT)} />}
  />
);
