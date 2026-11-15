import type { NextConfig } from "next";
import { staticHeaders } from "./lib/security";

const config: NextConfig = {
  // Docker builds want one self-contained server folder; hosts that run
  // `npm start` (Hostinger) want the normal build.
  output: process.env.NEXT_STANDALONE ? "standalone" : undefined,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: staticHeaders() }];
  },
};

export default config;
