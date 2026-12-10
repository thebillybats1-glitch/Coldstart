import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "lk.sinhaline.app",
  appName: "Sinhaline",
  webDir: "dist",
  server: {
    androidScheme: "https"
  },
  android: {
    backgroundColor: "#fafaf9"
  }
};

export default config;
