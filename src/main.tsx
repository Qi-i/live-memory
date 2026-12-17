import React from "react";
import ReactDOM from "react-dom/client";
import { AccessGate } from "./access";
import { ExperienceThemeProvider } from "./experience";
import { watchView } from "./ticketWatch";
import "./base.css";
import "./access.css";
import "./experience.css";
import "./archive.css";
import "./archiveBanner.css";
import "./statsPage.css";
import "./settingsPage.css";
import "./overlays.css";
import "./posterFrames.css";
import "./archivePolish.css";
import "./brand.css";
import "./liquidStage.css";
import "./ui/editorWorkflow.css";
import "./qidesign-v2.web.css";
import "./qidesign-v2.app.css";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
const ticketWatch = new URLSearchParams(window.location.search).get("view") === watchView;
// Switching the public application shell is reversible. Account writes stay
// fenced by the server-side V3 writer marker; classic V2 remains accessible.
const v3Production = import.meta.env.VITE_V3_PRODUCTION === "1";
const classicMode = v3Production && new URLSearchParams(window.location.search).has("v2-classic");
const v3Preview = import.meta.env.VITE_V3_PREVIEW === "1"
  && new URLSearchParams(window.location.search).has("v3-preview");
// The isolated V3 beta remains separate from the reversible production route.
const v3Beta = import.meta.env.VITE_V3_BETA === "1";
const v3RealWorkspace = v3Beta || (
  (v3Production && !classicMode) ||
  import.meta.env.VITE_V3_REAL_WORKSPACE === "1"
  && new URLSearchParams(window.location.search).has("v3-real-workspace")
);

if (v3Preview) {
  // Independent design laboratory; intentionally never touches user login,
  // IndexedDB, cloud sync or the production application state.
  void import("./ui/system/V3Preview").then(({ V3Preview }) => {
    root.render(<React.StrictMode><ExperienceThemeProvider><V3Preview /></ExperienceThemeProvider></React.StrictMode>);
  });
} else if (ticketWatch) {
  void import("./TicketWatchPage").then(({ TicketWatchPage }) => {
    root.render(<React.StrictMode><ExperienceThemeProvider><AccessGate><TicketWatchPage /></AccessGate></ExperienceThemeProvider></React.StrictMode>);
  });
} else if (v3RealWorkspace) {
  if ("QiHubNativeSnapshot" in window || "QiHubNativeMedia" in window ||
      "QiHubNativeMemoryCrud" in window) {
    void import("./infrastructure/qihubNativeV3Snapshot").then(
      ({ collectQiHubReadOnlySnapshot,
         listQiHubOriginalMediaCandidates, readQiHubVerifiedOriginalMedia,
         mutateQiHubNativeMemory }) => {
        if("QiHubNativeSnapshot" in window){
          Object.defineProperty(window, "__qihubReadOnlySnapshot", {
            value: collectQiHubReadOnlySnapshot, configurable: false,
          });
        }
        if("QiHubNativeMedia" in window){
          Object.defineProperty(window, "__qihubVerifiedOriginalMedia", {
            value: Object.freeze({
              list:listQiHubOriginalMediaCandidates,
              read:readQiHubVerifiedOriginalMedia,
            }),
            configurable: false,
          });
        }
        if("QiHubNativeMemoryCrud" in window){
          Object.defineProperty(window,"__qihubNativeMemoryCrud",{
            value:mutateQiHubNativeMemory,configurable:false,
          });
        }
      },
    );
  }
  void import("./ui/real/V3RealWorkspace").then(({ V3RealWorkspace }) => {
    root.render(
      <React.StrictMode>
        <ExperienceThemeProvider>
          <AccessGate><V3RealWorkspace /></AccessGate>
        </ExperienceThemeProvider>
      </React.StrictMode>,
    );
  });
} else {
  void import("./App").then(({default:App})=>root.render(
    <React.StrictMode>
      <ExperienceThemeProvider>
        <AccessGate>
          <App />
        </AccessGate>
      </ExperienceThemeProvider>
    </React.StrictMode>,
  ));
}

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    const base = import.meta.env.BASE_URL || "./";
    if (v3Beta) {
      navigator.serviceWorker.register(`${base}beta-sw.js`,{scope:base}).catch(() => undefined);
    } else {
      navigator.serviceWorker.register(`${base}sw.js`).catch(() => undefined);
    }
  });
}
