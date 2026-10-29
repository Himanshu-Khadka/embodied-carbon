import type { NextConfig } from "next";

const config: NextConfig = {
  // One self-contained server folder, so the app runs anywhere Node runs.
  output: "standalone",
};

export default config;
