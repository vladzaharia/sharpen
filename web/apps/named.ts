import { createContext, useContext } from "react";

/** The frame around an old screen has already named it, so the screen leaves out its own heading. */
export const NamedPage = createContext(false);
export const useNamed = () => useContext(NamedPage);
