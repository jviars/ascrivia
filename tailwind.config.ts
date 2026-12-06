import type { Config } from "tailwindcss"

const config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    "*.{js,ts,jsx,tsx,mdx}",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        // Lamplight: Newsreader for headings and the page, Hanken Grotesk for the interface.
        serif: ["var(--font-display)"],
        display: ["var(--font-display)"],
        sans: ["var(--font-ui)"],
        page: ["var(--paper-font)"],
        wordmark: ["var(--font-wordmark)"],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
          // Readable as text on panels, where the DEFAULT shade may be too dark or too light.
          text: "hsl(var(--destructive-text))",
        },
        warning: {
          DEFAULT: "hsl(var(--warning))",
          foreground: "hsl(var(--warning-foreground))",
          text: "hsl(var(--warning-text))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
          text: "hsl(var(--success-text))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // Theme-aware translucent ink for hairlines and wells; see --overlay in globals.css.
        overlay: "rgb(var(--overlay) / <alpha-value>)",
        // The writing desk behind the page, and the page itself.
        desk: "hsl(var(--desk) / <alpha-value>)",
        paper: {
          DEFAULT: "hsl(var(--paper) / <alpha-value>)",
          foreground: "hsl(var(--paper-foreground) / <alpha-value>)",
        },
        // The bookcloth spine down the side of the app.
        spine: {
          DEFAULT: "hsl(var(--spine) / <alpha-value>)",
          foreground: "hsl(var(--spine-foreground) / <alpha-value>)",
          muted: "hsl(var(--spine-muted) / <alpha-value>)",
          active: "hsl(var(--spine-active) / <alpha-value>)",
        },
        // Draft status ribbons: sketch, first draft, revised, final.
        ribbon: {
          sketch: "hsl(var(--ribbon-sketch) / <alpha-value>)",
          draft: "hsl(var(--ribbon-draft) / <alpha-value>)",
          revised: "hsl(var(--ribbon-revised) / <alpha-value>)",
          final: "hsl(var(--ribbon-final) / <alpha-value>)",
        },
        // Ascrivia's terracotta, for the brand pages; it doesn't change with themes.
        brand: {
          DEFAULT: "hsl(var(--brand-accent) / <alpha-value>)",
          soft: "hsl(var(--brand-accent-soft) / <alpha-value>)",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config

export default config
