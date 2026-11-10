// Visible branding in one place. Technical identifiers (package names,
// storage keys, env vars such as HOOPSEDGE_DEMO, the model version string,
// database and repo names) keep their original names on purpose.

export const BRAND = {
  /** the wordmark and conversational name: "Ask Slide" */
  name: "Slide",
  /** the full product name, for titles, metadata and onboarding */
  product: "Slide Picks",
  description:
    "NBA, NHL and UFC in one place. Model projections, fight research and sportsbook prices, with the reasoning behind each estimate.",
  tagline: "Know the number before you pick.",
  assistant: "Ask Slide",
  /** brand colors used outside CSS (manifest, theme-color, generated images) */
  colors: { night: "#0b0d12", paper: "#f5f6f8", blue: "#4c8dff" },
} as const;
