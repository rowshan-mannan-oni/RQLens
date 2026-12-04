import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `next build` writes a self-contained server to .next/standalone (used by the Dockerfile).
  output: "standalone",
  // Both chats now live under "Ask AI"; old links keep working (the query string is kept).
  async redirects() {
    return [
      {
        source: "/projects/:id/chat/:rest*",
        destination: "/projects/:id/ask/data/:rest*",
        permanent: false,
      },
      {
        source: "/projects/:id/literature/chat/:rest*",
        destination: "/projects/:id/ask/papers/:rest*",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
