import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./ui/styles.css";
import { createRoot } from "react-dom/client";
import { Session } from "./data/session";
import { App } from "./ui/App";

const root = createRoot(document.getElementById("root")!);
Session.start().then(
  (session) => root.render(<App session={session} />),
  (e) => {
    console.error(e);
    root.render(<main className="join"><h1>Scores can't be kept here</h1><p>This browser isn't letting the app store anything. A private window often causes this: open the app in an ordinary one.</p></main>);
  });
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("./service-worker.js").catch((e) => console.warn("No offline use", e));
