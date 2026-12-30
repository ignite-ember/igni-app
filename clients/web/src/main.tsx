import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ActivityDemo } from "./dev/ActivityDemo";
import { AgentsDemo } from "./dev/AgentsDemo";
import { AttachmentsDemo } from "./dev/AttachmentsDemo";
import { ChatScrollDemo } from "./dev/ChatScrollDemo";
import { CloudSwitchDemo } from "./dev/CloudSwitchDemo";
import { ComponentGallery } from "./dev/ComponentGallery";
import { HitlDemo } from "./dev/HitlDemo";
import { ImageZoomDemo } from "./dev/ImageZoomDemo";
import { NotificationsDemo } from "./dev/NotificationsDemo";
import { InterruptedBannerDemo } from "./dev/InterruptedBannerDemo";
import { OrchestrateDemo } from "./dev/OrchestrateDemo";
import { PanelsDemo } from "./dev/PanelsDemo";
import { PlanModeDemo } from "./dev/PlanModeDemo";
import { RedesignDemo } from "./dev/RedesignDemo";
import { ScheduleDemo } from "./dev/ScheduleDemo";
import { FadeDemo } from "./dev/FadeDemo";
import { PluginsCatalogDemo } from "./dev/PluginsCatalogDemo";
import { VisualizerStreamDemo } from "./dev/VisualizerStreamDemo";
import { WorkflowDemo } from "./dev/WorkflowDemo";
import { host } from "./lib/host";
import { bootMobile, SignInGate } from "./mobile";
import "./theme.css";
import "./workflow.css";

// Stamp ``data-host`` on <html> so host-conditional CSS (the
// Tauri layout tweaks) has something to key off. Tauri also stamps
// this itself from its INIT_SCRIPT — running twice is harmless,
// the values agree — and a plain browser tab gets ``web``.
document.documentElement.dataset.host = host.kind;
// igni mobile (src/mobile): marks the document and adds the phone's
// stylesheet, in the mobile build alone; the desktop and web builds have
// an empty stand-in here (src/mobile/build.ts).
bootMobile();

// Demo URLs:
//   ?demo=team           — the team-progress card the chat draws
//                          for a run of sub-agents, played back on
//                          a clock, plus the rest of the chat
//                          surface — see ``dev/OrchestrateDemo.tsx``.
//   ?demo=plan           — plan-mode (row 50) UI sandbox
//   ?demo=hitl           — HITL permission dialog variants
//   ?demo=chat-scroll    — headless Virtuoso scroll sandbox the
//                          chat-scroll e2e tests drive
//   ?demo=workflow       — workflow live-progress card sandbox
//                          (replays a canned event tape through
//                          ChatTranscript.applyWorkflowEvent + <WorkflowRun/>)
//   ?demo=interrupted    — interrupted-assistant banner states
//                          (cancelled / errored / abandoned /
//                          control) with click + keyboard event
//                          logging — see
//                          ``dev/InterruptedBannerDemo.tsx``.
//   ?demo=cloud          — the desktop's cloud switch: the control,
//                          the backend chip and every banner, plus a
//                          live panel the shell's pushes drive — see
//                          ``dev/CloudSwitchDemo.tsx``.
//   ?demo=activity       — the activity group in each of its
//                          states, clocks fixed — see
//                          ``dev/ActivityDemo.tsx``.
//   ?demo=attachments    — the files a sent message carries: the
//                          block under the message and the chip a
//                          mentioned file is drawn as — see
//                          ``dev/AttachmentsDemo.tsx``.
//   ?demo=image-zoom     — the file viewer's zoomable image: the
//                          picture at the fit scale and the zoom
//                          controls over it — see
//                          ``dev/ImageZoomDemo.tsx``.
//   ?demo=fade           — a playground for the top fade: blur
//                          strength, layers and reach, and where the
//                          opacity starts and ends — see ``dev/FadeDemo.tsx``.
//   ?demo=notifications — the notifications sheet over a mock floor
//                          and the toast stack in each severity — see
//                          ``dev/NotificationsDemo.tsx``.
//   ?demo=schedule       — scheduled runs: the sidebar's run groups, a
//                          run's chat, the task page's run mode and runs,
//                          and the toasts a run raises (&view=chat|task|toasts)
//   ?demo=gallery        — every component the app uses today, on one
//                          page with a table of contents — see
//                          ``dev/ComponentGallery.tsx``.
//   ?demo=agents        — the agents page: a panel per source, each a
//                          row of cards that scrolls sideways, the
//                          agents made this session, the empty pool
//                          and an agent's own page — see
//                          ``dev/AgentsDemo.tsx``.
//   ?demo=app            — force-load the real app (otherwise
//                          the dev Tauri shell, which has no
//                          address bar to type a query into,
//                          defaults to the interrupted-banner
//                          demo for the ongoing UI review).
const params = new URLSearchParams(window.location.search);
const demo = params.get("demo");

function pickRoot() {
  if (demo === "team") return <OrchestrateDemo />;
  if (demo === "plan") return <PlanModeDemo />;
  if (demo === "redesign") return <RedesignDemo />;
  if (demo === "hitl") return <HitlDemo />;
  if (demo === "chat-scroll") return <ChatScrollDemo />;
  if (demo === "viz-stream") return <VisualizerStreamDemo />;
  if (demo === "workflow") return <WorkflowDemo />;
  if (demo === "interrupted") return <InterruptedBannerDemo />;
  if (demo === "cloud") return <CloudSwitchDemo />;
  if (demo === "panels") return <PanelsDemo />;
  if (demo === "plugins") return <PluginsCatalogDemo />;
  if (demo === "activity") return <ActivityDemo />;
  if (demo === "attachments") return <AttachmentsDemo />;
  if (demo === "image-zoom") return <ImageZoomDemo />;
  if (demo === "fade") return <FadeDemo />;
  if (demo === "notifications") return <NotificationsDemo />;
  if (demo === "schedule") return <ScheduleDemo />;
  if (demo === "gallery") return <ComponentGallery />;
  if (demo === "agents") return <AgentsDemo />;
  // igni mobile asks for sign-in before the app, and its connection,
  // start (src/mobile/PhoneSignIn.tsx); elsewhere the gate is the app.
  return (
    <SignInGate>
      <App />
    </SignInGate>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>{pickRoot()}</StrictMode>,
);
