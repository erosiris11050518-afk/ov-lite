import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../app/globals.css";
import MixerClient from "../app/mixer-client";

const root = document.getElementById("root");

if (!root) throw new Error("ROOT_ELEMENT_MISSING");

createRoot(root).render(
  <StrictMode>
    <MixerClient />
  </StrictMode>,
);
