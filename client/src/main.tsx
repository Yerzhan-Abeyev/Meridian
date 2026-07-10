import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Self-hosted variable fonts — zero external font requests.
import "@fontsource-variable/inter";
import "@fontsource-variable/fraunces";
import "./styles/theme.css";
import App from "./App.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
