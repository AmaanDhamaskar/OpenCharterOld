import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // The development HMR cache can replay authorization reads even with no-store.
    serverComponentsHmrCache: false,
  },
  devIndicators: false,
  poweredByHeader: false,
  logging: { incomingRequests: { ignore: [/^\/auth\/confirm(?:[/?]|$)/u] } },
};

export default config;
