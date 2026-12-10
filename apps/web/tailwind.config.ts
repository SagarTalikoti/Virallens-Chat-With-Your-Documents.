import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "-apple-system", "sans-serif"],
      },
      colors: {
        brand: {
          primary: "#315ECA",
          hover: "#254DAA",
          tint: "#EEF3FC",
        },
        surface: {
          page: "#FFFFFF",
          secondary: "#F7F8FA",
        },
        ink: {
          primary: "#172033",
          secondary: "#667085",
        },
        line: {
          subtle: "#E5E7EB",
        },
        status: {
          success: "#15803D",
          warning: "#B45309",
          error: "#DC2626",
        },
      },
    },
  },
  plugins: [],
};

export default config;
