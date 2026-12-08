import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import Admin from "./Admin.jsx";
import { ReplayStage } from "./Replay.jsx";
import "./styles.css";

const path = location.pathname.replace(/\/+$/, "");
// ?replay is the framed screen the host page draws an applicant's recording into
const View = new URLSearchParams(location.search).has("replay") && window.parent !== window ? ReplayStage : path.endsWith("/admin") ? Admin : App;
createRoot(document.getElementById("root")).render(<View />);
