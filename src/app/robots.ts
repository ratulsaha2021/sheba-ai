import type { MetadataRoute } from "next";

/** The landing page is public; the staff portal and the API are not for search engines. */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", allow: "/", disallow: ["/portal", "/api"] }] };
}
