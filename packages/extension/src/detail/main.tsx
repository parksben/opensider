import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installScrollbarAutoHide } from "../sidepanel/scrollbars";
import "../sidepanel/styles.css";
import { AutomationDetail } from "./AutomationDetail";

installScrollbarAutoHide();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AutomationDetail />
  </StrictMode>,
);
