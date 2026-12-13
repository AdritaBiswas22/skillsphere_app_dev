import type { NextConfig } from "next";
import { checkHostedConfig } from "./src/lib/api-proxy/config";

// A build on Vercel stops here if the API addresses are missing or local.
checkHostedConfig(process.env);

/**
 * Headers for every response of the dashboard. The Content Security Policy
 * itself is set per request in src/proxy.ts (it carries a nonce).
 * Strict-Transport-Security belongs to the HTTPS front server in production.
 */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
