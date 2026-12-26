import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../sidepanel/styles.css";
import "./editor.css";
import { EditorPage } from "./EditorPage";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <EditorPage />
  </StrictMode>,
);
