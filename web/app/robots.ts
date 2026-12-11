import type { MetadataRoute } from "next";

// Read at request time: a hosted preview sets NOINDEX=1 without a rebuild.
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return process.env.NOINDEX === "1" ? { rules: { userAgent: "*", disallow: "/" } } : { rules: { userAgent: "*", allow: "/" } };
}
