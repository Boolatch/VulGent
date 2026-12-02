import { checkFlag } from "@/lib/ctf/judge";
import { challenges } from "@/lib/ctf/challenges";

export const runtime = "nodejs";

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request) {
  let input;
  try { input = await request.json(); }
  catch { return reply({ error: "Paste a flag to submit it." }, 400); }
  if (!challenges.some(({ id }) => id === input?.id)) return reply({ error: "Challenge unavailable." }, 404);
  const flag = typeof input?.flag === "string" ? input.flag.trim() : "";
  if (!/^FLAG\{[^{}\s]{1,240}\}$/.test(flag)) {
    return reply({ error: "Use the format FLAG{...}." }, 400);
  }
  let result;
  try { result = checkFlag(flag); }
  catch { return reply({ error: "Flag validation is unavailable. Check with your event organizer." }, 503); }
  if (!result.available) return reply({ error: "No workspace flags have been configured yet." }, 503);
  if (result.id !== input.id) return reply({ error: "This flag does not match the challenge." }, 422);
  return reply({ id: result.id });
}
