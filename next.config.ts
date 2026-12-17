import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  /**
   * /settings used to hold every product's configuration. Each product now has
   * its own page; old links land on Collection, which is what /settings was.
   * Not permanent, so a browser does not cache the old layout.
   */
  async redirects() {
    return [{ source: "/settings", destination: "/collection/settings", permanent: false }];
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "**" }],
  },
};

export default nextConfig;
