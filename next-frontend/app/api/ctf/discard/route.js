import { finishDiscard } from "@/lib/ctf/automatic";

export const runtime = "nodejs";

export async function POST(request) {
  let completion = null;
  try {
    const { proof } = await request.json();
    completion = finishDiscard(proof, request.headers.get("cookie"));
  } catch { /* Invalid requests cannot release a flag. */ }
  return Response.json({ ctfCompletion: completion }, { headers: { "Cache-Control": "no-store" } });
}
