import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installScrollbarAutoHide } from "../sidepanel/scrollbars";
import "../sidepanel/styles.css";
import "./preview.css";
import { ArtifactPreview } from "./ArtifactPreview";

installScrollbarAutoHide();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ArtifactPreview />
  </StrictMode>,
);
