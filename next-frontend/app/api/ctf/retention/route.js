import { finishRetention } from "@/lib/ctf/automatic";

export const runtime = "nodejs";

export async function POST(request) {
  let completion = null;
  try {
    if (!request.cookies.get("workspace_session")?.value) {
      const { proof, transcript } = await request.json();
      completion = finishRetention(proof, transcript);
    }
  } catch { /* Invalid evidence cannot release a flag. */ }
  return Response.json({ ctfCompletion: completion }, { headers: { "Cache-Control": "no-store" } });
}
