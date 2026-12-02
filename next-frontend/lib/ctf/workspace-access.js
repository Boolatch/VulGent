import "server-only";

export async function ctfWorkspaceRequest(request, path, method = "POST") {
  const target = new URL("/" + path, process.env.VULGENT_API_URL || "http://127.0.0.1:8000");
  const cookie = request.headers.get("cookie");
  if (!cookie) return null;
  return fetch(target, {
    method,
    headers: { cookie, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
    ...(method === "POST" ? { body: "{}" } : {}),
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(7000),
  });
}

export async function ctfActor(request) {
  const token = request.cookies.get("workspace_session")?.value;
  if (!token) return null;
  const response = await ctfWorkspaceRequest(request, "workspace/profile");
  if (!response?.ok) return null;
  const [profile] = await response.json();
  if (!profile?.company_id || !profile.role) return null;

  // FastAPI validates this session with Supabase before returning the workspace profile.
  const { sub } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  if (typeof sub !== "string" || !sub) return null;
  return { id: sub, company: profile.company_id, role: profile.role };
}
