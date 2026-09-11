import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Family Voices uploads (parent recordings, ~1-2MB cleaned MP3, but callers
    // may send larger) pass through the Proxy, which buffers the request body.
    // The DEFAULT cap is 10MB and Next SILENTLY TRUNCATES anything larger (no
    // error — you'd get a corrupt partial audio file). Raise it so uploads up to
    // ~25MB arrive intact end-to-end.
    // NOTE: this governs the local/Tailscale server. Vercel's platform still
    // caps serverless request bodies at ~4.5MB, so >4.5MB uploads must use the
    // direct local/Tailscale URL, not fish-speech-ui.vercel.app.
    proxyClientMaxBodySize: "32mb",
  },
};

export default nextConfig;
