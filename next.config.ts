import type { NextConfig } from "next";

// Page CSP with a per-request nonce is set in src/proxy.ts. These headers cover every response.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["pg", "sharp", "playwright-core", "yjs"],
  experimental: {
    // Above the largest body a route accepts (image uploads and base64 chapter saves), each of which
    // enforces its own lower limit. The 10 MB default would cut long saves short.
    proxyClientMaxBodySize: "16mb",
  },
  headers: async () => [{ source: "/(.*)", headers: securityHeaders }],
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
