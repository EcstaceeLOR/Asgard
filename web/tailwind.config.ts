import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "./components/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#090817",
        panel: "#111027",
        violet: "#8b5cf6",
        mint: "#57e4b2",
      },
      boxShadow: {
        glow: "0 0 28px rgba(139, 92, 246, 0.25)",
      },
    },
  },
  plugins: [],
};

export default config;
