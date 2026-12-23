import { useContext } from "react";
import { FrameContext } from "../frame";

/** The app this account stands in, unknown outside the shell. */
export const useFrameApp = () => useContext(FrameContext)?.app;
