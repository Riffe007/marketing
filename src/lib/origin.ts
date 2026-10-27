/** The hub's public address, used in links that leave the hub (emails, sign-in return pages). */
export function hubOrigin() {
  if (process.env.HUB_URL) return process.env.HUB_URL.replace(/\/+$/, "");
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return production ? `https://${production}` : "http://localhost:3000";
}
