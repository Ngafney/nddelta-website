import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import Board from "./components/Board.jsx";
import Admin from "./components/Admin.jsx";
import "./styles.css";

const path = location.pathname.replace(/\/+$/, "");
const View = path.endsWith("/admin") ? Admin : path.endsWith("/board") ? Board : App;
createRoot(document.getElementById("root")).render(<View />);
