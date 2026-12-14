import { ComponentProvider } from "@sharpen/ui";
import "@sharpen/ui/styles.css";
import { createRoot } from "react-dom/client";
import GameReply from "./GameReply.js";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root.");

createRoot(root).render(
  <ComponentProvider>
    <GameReply level={1} />
  </ComponentProvider>,
);
