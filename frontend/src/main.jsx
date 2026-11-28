import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";

const root = createRoot(document.getElementById("root"));
const application = (
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
const pathname = window.location.pathname.replace(/\/+$/, "") || "/";

if (pathname === "/login") {
  import("../../static/login.css").then(() => root.render(application));
} else {
  root.render(application);
}
