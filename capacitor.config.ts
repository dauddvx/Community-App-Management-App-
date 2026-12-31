import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.communitymaintenance.portal",
  appName: "Community Maintenance Portal",
  webDir: "apps/web/dist",
  includePlugins: ["@capacitor/camera", "@capacitor/status-bar"],
  server: {
    androidScheme: "https",
    iosScheme: "capacitor"
  }
};

export default config;
