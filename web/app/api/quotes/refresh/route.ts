import { getViewer } from "@/lib/data";

export async function POST(request: Request) {
  const headers = { "cache-control": "no-store" };
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Same-origin requests only." }, { status: 403, headers });
  const viewer = await getViewer();
  if (!viewer?.groups.length) return Response.json({ error: "Sign in with group membership." }, { status: 401, headers });
  // Intentionally no Odds API, workflow dispatch or writable budget connection.
  return Response.json({ status: "published_cache_only", paid_requests: 0, refresh_enabled: false, reason: "budget_approval_required" }, { headers });
}
