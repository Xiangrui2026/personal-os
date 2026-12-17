import { defineConfig } from "vite";

// The Android system WebView can lag behind the desktop version of Chromium.
export default defineConfig({
  build: { target: "chrome66", cssTarget: "chrome66" },
});
