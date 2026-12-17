import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  /**
   * /settings used to hold every product's configuration. Each product now has
   * its own page; old links land on Collection, which is what /settings was.
   * Not permanent, so a browser does not cache the old layout.
   */
  async redirects() {
    // Collection moved under /collection so each product has its own tab.
    // Old links keep working; query strings are carried over.
    return [
      { source: "/", destination: "/collection", permanent: false },
      { source: "/settings", destination: "/collection/settings", permanent: false },
      { source: "/subscriptions", destination: "/collection/plans", permanent: false },
      { source: "/orders", destination: "/collection/payments", permanent: false },
      { source: "/orders/:id", destination: "/collection/payments/:id", permanent: false },
      { source: "/wallets", destination: "/collection/wallets", permanent: false },
    ];
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
};

export default nextConfig;
