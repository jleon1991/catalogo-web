import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "./index.css";
import App from "./App";

const root = document.getElementById("root");
createRoot(root).render(<App />);