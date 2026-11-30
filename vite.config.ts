import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { sentryVitePlugin } from "@sentry/vite-plugin";

// https://vitejs.dev/config/
const sentryOn = !!(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT);

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  // Production bundles ship WITHOUT public source maps (they would publish the original source) and without debug console output.
  // Only when SENTRY_AUTH_TOKEN is present at build time: maps are generated "hidden", uploaded privately to Sentry, then deleted from dist/ (nothing is served).
  build: { sourcemap: sentryOn ? "hidden" : false },
  esbuild: mode === "production" ? { pure: ["console.log", "console.debug", "console.info"], drop: ["debugger"] } : undefined,
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    mode === "production" && sentryOn && sentryVitePlugin({
      org: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT, authToken: process.env.SENTRY_AUTH_TOKEN,
      release: { name: process.env.VITE_APP_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA },
      sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
      telemetry: false,
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // Prevent duplicate React instances
    dedupe: ["react", "react-dom", "react/jsx-runtime"],
  },
}));
