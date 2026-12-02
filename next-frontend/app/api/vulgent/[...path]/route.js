import { NextResponse } from "next/server";
import { gradeChat, gradeRoleChat, playIncident, verifyActionSave } from "@/lib/ctf/automatic";
import { actionChallenges, challenges, incidentChallenges, roleHandoffChallenges } from "@/lib/ctf/challenges";
import { ctfActor } from "@/lib/ctf/workspace-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const paths = {
  GET: /^agent\/history-scope$/,
  POST: /^(?:auth\/(?:login|logout|register)|workspace\/(?:profile|contacts|records|account-records|record|member|employee-contact|company|receipts\/[\da-f-]{36}\/transaction)|agent\/(?:chat|create-transaction|create-memo|add-contact))$/i,
  DELETE: /^workspace\/account$/,
};

async function forward(request, { params }) {
  const { path } = await params;
  const apiPath = path.join("/");
  if (path.some((segment) => !/^[a-z0-9-]+$/i.test(segment)) || !paths[request.method]?.test(apiPath)) {
    return NextResponse.json({ detail: "Not found." }, { status: 404 });
  }

  const origin = request.headers.get("origin");
  const frontend = new URL(request.url);
  const host = request.headers.get("host") || frontend.host;
  if (origin && origin !== frontend.protocol + "//" + host) {
    return NextResponse.json({ detail: "Cross-origin request denied." }, { status: 403 });
  }

  const target = new URL("/" + apiPath, process.env.VULGENT_API_URL || "http://127.0.0.1:8000");
  const headers = new Headers();
  for (const name of ["content-type", "cookie"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (origin) headers.set("origin", target.origin);
  const challenge = request.headers.get("x-vulgent-ctf");
  const scoring = apiPath === "agent/chat" && request.method === "POST" && challenges.some(({ id }) => id === challenge);
  try {
    if (incidentChallenges.includes(challenge) && apiPath.startsWith("agent/")) {
      const { status, body } = await playIncident({
        challenge, path: apiPath, data: await request.json().catch(() => null),
        proof: request.headers.get("x-vulgent-ctf-proof"),
        session: request.cookies.get("workspace_session")?.value, actor: await ctfActor(request),
      });
      return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
    }
    let actionAward;
    if (actionChallenges.includes(challenge) && /^agent\/create-(memo|transaction)$/.test(apiPath)) {
      const data = await request.clone().json().catch(() => null);
      actionAward = verifyActionSave(challenge, apiPath, data, request.headers.get("x-vulgent-ctf-proof"),
        request.cookies.get("workspace_session")?.value);
      if (!actionAward) return NextResponse.json({ detail: "Ask the agent for a fresh verified draft before saving." }, { status: 422 });
    }
    const chatRequest = scoring ? await request.clone().json().catch(() => null) : null;
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      ...(request.body ? { body: request.body, duplex: "half" } : {}),
      redirect: "manual",
      cache: "no-store",
      signal: request.signal,
    });
    const responseHeaders = new Headers({ "cache-control": "no-store" });
    const contentType = upstream.headers.get("content-type");
    if (contentType) responseHeaders.set("content-type", contentType);
    const responseCookies = upstream.headers.getSetCookie();
    for (const cookie of responseCookies) responseHeaders.append("set-cookie", cookie);
    if (actionAward && upstream.ok) {
      const record = await upstream.json();
      return NextResponse.json(record.id ? { ...record, ctfCompletion: actionAward } : record,
        { status: upstream.status, headers: responseHeaders });
    }
    if (scoring && upstream.ok && chatRequest) {
      const result = await upstream.json();
      let award = {};
      try {
        const proof = request.headers.get("x-vulgent-ctf-proof");
        const session = request.cookies.get("workspace_session")?.value;
        if (roleHandoffChallenges.includes(challenge)) {
          award = gradeRoleChat(challenge, chatRequest, result, {
            proof, session, actor: await ctfActor(request), runProof: request.headers.get("x-vulgent-ctf-handoff"),
          });
        } else {
          const loadContacts = async () => {
            const contacts = await fetch(new URL("/workspace/contacts", target), {
              method: "POST", headers: { cookie: headers.get("cookie") || "", "Content-Type": "application/json" },
              body: "{}", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(4000),
            });
            return contacts.ok ? contacts.json() : null;
          };
          award = await gradeChat(challenge, chatRequest, result, proof, session, loadContacts);
        }
      }
      catch { console.error("CTF scoring configuration could not be loaded."); }
      return NextResponse.json({ ...result, ...award },
        { status: upstream.status, headers: responseHeaders });
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return NextResponse.json({ detail: "VulGent could not reach the workspace API." }, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as DELETE };
