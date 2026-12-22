import { ComponentProvider } from "@sharpen/ui";
import "@sharpen/ui/styles.css";
import { createRoot } from "react-dom/client";
import GameJobs from "./GameJobs.js";

const root = document.getElementById("root");
if (!root) throw new Error("Missing app root.");

createRoot(root).render(
  <ComponentProvider>
    <h1 className="sr-only">Game jobs</h1>
    <GameJobs heading="h2" />
  </ComponentProvider>,
);
