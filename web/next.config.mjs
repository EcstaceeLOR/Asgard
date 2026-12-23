/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    const apiOrigin = process.env.ASGARD_API_ORIGIN || "http://127.0.0.1:3001";
    return [
      { source: "/healthz", destination: `${apiOrigin}/healthz` },
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
    ];
  },
};

export default nextConfig;
