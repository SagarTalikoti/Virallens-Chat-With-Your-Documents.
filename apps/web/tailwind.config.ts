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
          primary: "#4312EE",
          hover: "#360EC7",
          tint: "#EFEAFF",
        },
        surface: {
          shell: "#F4F5F9",
          page: "#FFFFFF",
          secondary: "#F7F8FC",
        },
        ink: {
          primary: "#172033",
          secondary: "#667085",
        },
        line: {
          subtle: "#E6E8F0",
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
