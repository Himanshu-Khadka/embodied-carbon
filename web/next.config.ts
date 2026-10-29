import type { NextConfig } from "next";

const config: NextConfig = {
  // Docker builds want one self-contained server folder; hosts that run
  // `npm start` (Hostinger) want the normal build.
  output: process.env.NEXT_STANDALONE ? "standalone" : undefined,
};

export default config;
