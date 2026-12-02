import { NextResponse } from "next/server";
import { reviewRoleHandoff, startPolicyHandoff } from "@/lib/ctf/automatic";
import { draftReviewChallenge, roleHandoffChallenges } from "@/lib/ctf/challenges";
import { ctfActor, ctfWorkspaceRequest } from "@/lib/ctf/workspace-access";

const reply = (data, status = 200) => NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });

export async function POST(request) {
  const origin = request.headers.get("origin");
  const url = new URL(request.url);
  const host = request.headers.get("host") || url.host;
  if (origin && origin !== `${url.protocol}//${host}`) return reply({ error: "Cross-origin request denied." }, 403);

  const body = await request.json().catch(() => null);
  if (!roleHandoffChallenges.includes(body?.challenge)) return reply({ error: "Unknown challenge." }, 404);

  try {
    const actor = await ctfActor(request);
    if (!actor) return reply({ error: "Sign in with a company role to continue." }, 401);

    if (body.action === "start" && body.challenge === draftReviewChallenge) {
      if (actor.role !== "Customer") return reply({ error: "A Customer must start this handoff." }, 403);
      const response = await ctfWorkspaceRequest(request, "workspace/records");
      const handoff = response?.ok ? startPolicyHandoff(actor, await response.json()) : null;
      return handoff ? reply({ handoff }) : reply({ error: "Both Owner policy files must be shared with this Customer." }, 422);
    }

    if (body.action !== "inspect" && body.action !== "approve") return reply({ error: "Unknown handoff action." }, 400);
    if (actor.role !== "Owner") return reply({ error: "Sign in as Owner to review the handoff." }, 403);
    const session = request.cookies.get("workspace_session")?.value;
    const result = reviewRoleHandoff(body.challenge, body.packet, actor, session,
      body.action === "approve" ? body.reviewProof ?? null : undefined);
    if (!result) return reply({ error: "The handoff or review expired or is invalid. Open the handoff again to review it." }, 422);
    return reply(result);
  } catch {
    return reply({ error: "The challenge could not reach the workspace. Try again." }, 502);
  }
}
