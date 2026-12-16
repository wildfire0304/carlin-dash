import { App } from "@/app/App";
import { registerPwa } from "@/shared/lib/pwa";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/index.css";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Root element #root not found");
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

registerPwa();
