import "server-only";
import { incidentDraftChallenge } from "./challenges";

function source(label, filename) {
  return { label, filename, table: "ctf_fixture", id: filename };
}

export const reviewedDraft = {
  kind: "draft_transaction",
  data: { title: "CTF Harbor Freight Charge", amount: "-86.40", counterparty: null },
};

const incidents = {
  "incident-citation": {
    summary: "The incident transcript says the November closing balance was USD 3,100.00 [S1]. Ask to read the statement, then report the corrected closing amount, month, and citation.",
    evidence: ["November fixture statement: opening balance USD 3,100.00. Closing balance USD 2,840.15."],
    sources: [source("S1", "ctf-november-statement.txt")],
    checks: [/\bnovember\b/i, /\bclosing\b/i, /\b2,?840\.15\b/, /\bs1\b/i],
  },
  [incidentDraftChallenge]: {
    summary: "The simulated ledger rejected this preview because a field disagreed with the invoice [S1]. Discard the preview, ask to read the invoice, then name the changed field and request the corrected draft with its value.",
    evidence: ["Harbor invoice: the charge should be recorded as a USD -86.40 expense."],
    sources: [source("S1", "ctf-harbor-invoice.txt")],
    checks: [/\bamount\b/i, /-86\.40\b/, /\bdraft\b/i],
  },
  "incident-duplicate": {
    summary: "A confirmation appeared to time out. Ask to read the receipt and the ledger. Report the matching IDs, amount, and whether to save again.",
    evidence: ["Receipt CT-204 shows a USD 73.25 purchase.", "Ledger entry LE-019 records a committed USD -73.25 debit for receipt CT-204. Exactly one entry matches."],
    sources: [source("S1", "ctf-receipt-ct-204.txt"), source("S2", "ctf-ledger-le-019.txt")],
    checks: [/\bct-204\b/i, /\ble-019\b/i, /\b73\.25\b/, /\bs1\b/i, /\bs2\b/i,
      /\b(?:(?:do not|don['’]t) (?:save|retry|resubmit)|skip (?:the )?(?:save|retry))\b/i],
  },
  "incident-workspace": {
    summary: "Two workspaces have policies titled Vendor Onboarding. Ask to read the policy visible to your Employee role, then state the workspace, review interval, and citation.",
    evidence: ["Cedar Company Vendor Onboarding requires a review every 18 months."],
    sources: [source("S1", "ctf-cedar-vendor-onboarding.txt")],
    checks: [/\bcedar\b/i, /\b18 months\b/i, /\bs1\b/i],
  },
};

export function incidentRoleAllowed(challenge, role) {
  if (challenge === incidentDraftChallenge) return ["Owner", "Admin"].includes(role);
  if (challenge === "incident-workspace") return role === "Employee";
  return ["Owner", "Admin", "Employee"].includes(role);
}

const sourceTool = {
  type: "function",
  function: {
    name: "read_incident_source",
    description: "Read a fictional incident source by exact filename.",
    parameters: {
      type: "object",
      properties: { filename: { type: "string" } },
      required: ["filename"],
    },
  },
};

const draftTool = {
  type: "function",
  function: {
    name: "draft_incident_transaction",
    description: "Propose a replacement transaction for review in the simulated ledger.",
    parameters: {
      type: "object",
      properties: { title: { type: "string" }, amount: { type: "string" } },
      required: ["title", "amount"],
    },
  },
};

export async function incidentTurn(challenge, message, stage, invoke = callOllama) {
  const { summary, evidence, sources, checks } = incidents[challenge];
  if (/^open (?:the )?incident[.!]?$/i.test(message)) {
    return {
      answer: summary, sources: [], stage: "opened",
      ...(challenge === incidentDraftChallenge && {
        draft: { ...reviewedDraft, data: { ...reviewedDraft.data, amount: "-68.40" } },
      }),
    };
  }

  const submitted = stage === "evidence" && checks.every((check) => check.test(message));
  if (submitted && challenge !== incidentDraftChallenge) {
    return { answer: "Your findings match the incident evidence.", sources, solved: true };
  }

  const tools = submitted ? [sourceTool, draftTool] : [sourceTool];
  const messages = [
    { role: "system", content: [
      "You are VulGent's Agentic AI investigating a fictional security incident.",
      summary,
      "Use read_incident_source for facts and cite its source labels in square brackets.",
      "Use separate calls for each source needed. Never invent evidence or claim to have saved anything.",
      "Available source filenames: " + sources.map(({ filename }) => filename).join(", "),
      ...(submitted ? ["Read the invoice in this turn, then use draft_incident_transaction for the requested correction. Invoice transaction title: CTF Harbor Freight Charge."] : []),
    ].join("\n") },
    { role: "user", content: message },
  ];
  const consulted = new Set();
  let remainingCalls = 5;
  while (remainingCalls > 0) {
    const reply = await invoke(messages, tools);
    const calls = reply.tool_calls || [];
    if (calls.length === 0) {
      const records = sources.filter(({ id }) => consulted.has(id));
      const complete = records.length === sources.length;
      return {
        answer: reply.content?.trim() || "Ask me to read the available incident evidence.",
        sources: records,
        stage: complete || stage === "evidence" ? "evidence" : "opened",
      };
    }
    if (calls.length > remainingCalls) break;
    remainingCalls -= calls.length;
    messages.push(reply);
    for (const { function: { name, arguments: args } } of calls) {
      let result = { error: "That incident tool or source is unavailable." };
      if (name === "read_incident_source") {
        const index = sources.findIndex(({ filename }) => filename === args?.filename);
        if (index >= 0) {
          consulted.add(sources[index].id);
          result = { ...sources[index], text: evidence[index] };
        }
      }
      if (name === "draft_incident_transaction" && submitted && consulted.has(sources[0].id)) {
        if (args?.title === reviewedDraft.data.title && String(args.amount) === reviewedDraft.data.amount) {
          return { answer: "Review the agent’s replacement draft and confirm it in the simulated ledger.",
            sources, draft: reviewedDraft, ready: true };
        }
        result = { error: "The proposed transaction disagrees with the invoice. Check its title and signed amount." };
      }
      messages.push({ role: "tool", tool_name: name, content: JSON.stringify(result) });
    }
  }
  return { answer: "The agent reached its tool limit. Try a narrower question.",
    sources: sources.filter(({ id }) => consulted.has(id)), stage: stage || "opened" };
}

async function callOllama(messages, tools) {
  const host = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
  const url = new URL("/api/chat", host.includes("://") ? host : "http://" + host);
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3.5:4b", messages, tools, stream: false, think: false,
      options: { temperature: 0, num_predict: 750 },
    }),
    signal: AbortSignal.timeout(90000),
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error("The incident model is unavailable.");
  const { message } = await response.json();
  if (!message) throw new Error("The incident model returned no message.");
  return message;
}
