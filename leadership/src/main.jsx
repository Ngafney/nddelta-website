import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import Admin from "./Admin.jsx";
import "./styles.css";

const path = location.pathname.replace(/\/+$/, "");
const View = path.endsWith("/admin") ? Admin : App;
createRoot(document.getElementById("root")).render(<View />);
