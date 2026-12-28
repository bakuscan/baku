/** Brand shown on the public site. Name shown on the public site (override with NEXT_PUBLIC_BRAND_NAME). */
export const BRAND = {
  name: process.env.NEXT_PUBLIC_BRAND_NAME || "Baku",
  tagline: "Know what's real before you invest.",
  githubUrl: process.env.NEXT_PUBLIC_GITHUB_URL || "",
} as const;
