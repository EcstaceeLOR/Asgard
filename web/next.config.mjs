/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [{ source: "/activity", destination: "/history", permanent: false }];
  },
  async rewrites() {
    const apiOrigin = process.env.ASGARD_API_ORIGIN || "http://127.0.0.1:3001";
    if (process.env.VERCEL === "1" && !/^https:\/\//i.test(apiOrigin)) {
      throw new Error("ASGARD_API_ORIGIN must be an HTTPS backend URL for Vercel deployments");
    }
    return [
      { source: "/healthz", destination: `${apiOrigin}/healthz` },
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
    ];
  },
};

export default nextConfig;
