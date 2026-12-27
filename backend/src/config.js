export function getAllowedClientOrigins() {
  const origins = new Set([process.env.CLIENT_URL || "http://localhost:5173"]);
  if (process.env.NODE_ENV !== "production") {
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:5173");
  }
  return origins;
}
