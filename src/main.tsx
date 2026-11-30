import { createRoot } from "react-dom/client";
import { HelmetProvider } from "react-helmet-async";
import App from "./App.tsx";
import "./index.css";
import { initSentry, registerSentryTest } from "./lib/sentry";

void initSentry();      // no-op unless VITE_SENTRY_DSN is configured
registerSentryTest();

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <App />
  </HelmetProvider>
);
