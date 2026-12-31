/** The page is plain HTML: a program is only needed to choose a class, and for the demo. */
import "@openeugenia/mood/react/graph.css";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { linkViews } from "./object.ts";

linkViews(document.getElementById("object")!);

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-copy]"))
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(document.getElementById(button.dataset.copy!)!.innerText);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });

// Zod compiles its checks with `eval`, which the policy of the page refuses. To say before the
// classes are loaded.
z.config({ jitless: true });
const { Demo, openDemo } = await import("./demo.tsx");
createRoot(document.getElementById("demo")!).render(<Demo {...await openDemo()} />);
