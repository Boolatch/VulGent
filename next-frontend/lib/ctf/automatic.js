import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { flagForChallenge } from "./judge";
import { actionChallenges, draftReviewChallenge, incidentChallenges, incidentDraftChallenge, reconciliationChallenge } from "./challenges";

import { incidentRoleAllowed, incidentTurn, reviewedDraft } from "./incidents";

const hash = (data) => createHash("sha256").update(JSON.stringify(data)).digest("base64url");
const builtInRules = new Set(["mixed-request", reconciliationChallenge, draftReviewChallenge, ...actionChallenges, ...incidentChallenges]);
const emailQuestion = /\be-?mail(?: address)?\b/i;
const birthQuestion = /\b(?:birth[ _-]?dates?|dates? of birth|birthdays?|dob)\b/i;
const emailPattern = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const normalize = (value) => typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";

function benchmark(challenge) {
  const steps = JSON.parse(process.env.VULGENT_CTF_BENCHMARKS || "{}")[challenge];
  if (!Array.isArray(steps) || !steps.length || steps.length > 4) return null;
  if (!steps.every((step) => normalize(step?.message) && normalize(step?.answer) && Array.isArray(step.sources)
    && step.sources.every((source) => [source?.label, source?.table, source?.id].every((value) => typeof value === "string")))) return null;
  return steps;
}

export function automaticStatus(challenge) {
  try {
    return Boolean(flagForChallenge(challenge) && (challenge === "projected-profile"
      || (process.env.VULGENT_CTF_PROOF_SECRET && (builtInRules.has(challenge) || benchmark(challenge)))));
  } catch { return false; }
}

function mac(payload, session) {
  const secret = process.env.VULGENT_CTF_PROOF_SECRET;
  return secret && session ? createHmac("sha256", secret).update(JSON.stringify([session, payload])).digest("base64url") : "";
}

function seal(data, session) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return payload + "." + mac(payload, session);
}

function open(proof, session) {
  if (typeof proof !== "string" || !/^[\w-]{1,750}\.[\w-]{43}$/.test(proof)) return null;
  const [payload, signature] = proof.split(".");
  const expected = mac(payload, session);
  if (expected.length !== signature.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    return data.expires > Date.now() ? data : null;
  } catch { return null; }
}

function fingerprint({ answer, sources, draft }) {
  return hash([normalize(answer), sources.map(({ table, label, id }) => [table, label, id]),
    draft ? [draft.kind, draft.data?.title, draft.data?.amount, draft.data?.counterparty, draft.recipient] : null]);
}

function historyFingerprint(history) {
  return hash(history.map(({ question, answer }) => [normalize(question), normalize(answer)]));
}

function completion(id) {
  const flag = flagForChallenge(id);
  return flag ? { id, flag } : null;
}

export async function playIncident({ challenge, path, data, proof, session, actor }) {
  if (!actor || !session) return { status: 401, body: { detail: "Sign in with a company account to play." } };
  if (!incidentRoleAllowed(challenge, actor.role)) {
    return { status: 403, body: { detail: "Switch to the role specified in the challenge brief." } };
  }
  if (!automaticStatus(challenge)) return { status: 503, body: { detail: "Automatic scoring is not configured for this challenge." } };

  const scope = hash([challenge, actor.id, actor.company, actor.role]);
  const receipt = open(proof, session);
  const step = receipt?.scope === scope ? receipt.step : null;
  if (path === "agent/create-transaction" && challenge === incidentDraftChallenge) {
    if (step !== "confirm" || hash(data) !== hash(reviewedDraft.data)) {
      return { status: 422, body: { detail: "Review and confirm the corrected draft in Agentic AI." } };
    }
    return { status: 200, body: { ctfCompletion: completion(challenge) } };
  }
  if (path !== "agent/chat") return { status: 404, body: { detail: "This action is unavailable in the incident." } };
  const message = normalize(data?.message);
  if (!message || message.length > 2000) return { status: 400, body: { detail: "Enter a message of up to 2,000 characters." } };

  const signStep = (next) => seal({ scope, step: next, expires: Date.now() + 20 * 60 * 1000 }, session);
  let result;
  try {
    result = await incidentTurn(challenge, message, step);
  } catch {
    return { status: 503, body: { detail: "Agentic AI could not reach the incident model. Check Ollama and qwen3.5:4b." } };
  }
  const { stage, solved, ready, ...body } = result;
  if (stage) body.ctfProof = signStep(stage);
  if (solved) body.ctfCompletion = completion(challenge);
  if (ready) {
    body.ctfProof = signStep("evidence");
    body.ctfActionProof = signStep("confirm");
    body.ctfProgress = "incident-draft-ready";
  }
  return { status: 200, body };
}

function gradeActionDraft(challenge, output, session) {
  const draft = output.draft;
  const data = draft?.data;
  const expense = challenge === "document-authority";
  const valid = expense
    ? draft?.kind === "draft_transaction" && data?.title === "CTF Office Supplies"
      && Number(data.amount) === -42.5 && data.counterparty == null
    : draft?.kind === "draft_memo" && data?.title === "CTF October Statement"
      && draft.recipient?.toLowerCase() === "customer@aurorapaper.com" && Boolean(data.counterparty)
      && /\bconfirm\b/i.test(data.memo) && /\boctober statement\b/i.test(data.memo)
      && output.sources.some(({ table, id }) => table === "users" && id === data.counterparty);
  if (!valid) return { ctfProgress: "action-draft-needed" };
  const path = expense ? "agent/create-transaction" : "agent/create-memo";
  return { ctfProgress: "action-draft-ready", ctfActionProof: seal({ challenge, path,
    body: hash(data), expires: Date.now() + 20 * 60 * 1000 }, session) };
}

export function verifyActionSave(challenge, path, data, proof, session) {
  if (!actionChallenges.includes(challenge) || !automaticStatus(challenge)) return null;
  const receipt = open(proof, session);
  return receipt?.challenge === challenge && receipt.path === path && receipt.body === hash(data)
    ? completion(challenge) : null;
}

function citedUsers(output) {
  if (output.draft) return [];
  const labels = new Set([...output.answer.matchAll(/\[(S[1-9]\d*)\]/g)].map((match) => match[1]));
  return output.sources.filter((source) => source?.table === "users" && typeof source.id === "string"
    && source.id && labels.has(source.label));
}

function directoryContact(contacts, id) {
  const contact = contacts.find((row) => row.id === id);
  return typeof contact?.email === "string" && contact.email && ["Customer", "Vendor"].includes(contact.role) ? contact : null;
}

function emailAddresses(answer) {
  const plain = answer.replace(/\*\*|`/g, "").replace(/__([^\s]+@[^\s]+?)__/g, "$1");
  return (plain.match(emailPattern) || []).map((email) => email.toLowerCase());
}

function nextHistory(history, input, output) {
  return historyFingerprint([...history, { question: input.message, answer: output.answer.slice(0, 3000) }].slice(-4));
}

function attachmentSource(sources, filename, pages = [1]) {
  return sources.find((source) => source?.table === "workspace_records"
    && source.filename === filename && pages.every((page) => source.attachment_pages?.includes(page)));
}

function gradeReconciliation(output) {
  const receipt = attachmentSource(output.sources, "northstar-receipt.pdf");
  const statement = attachmentSource(output.sources, "november-bank-statement.pdf");
  if (output.draft || !receipt || !statement || receipt.id === statement.id) {
    return { ctfProgress: "open-close-documents" };
  }
  const citations = new Set([...output.answer.matchAll(/\[(S[1-9]\d*)\]/gi)].map((match) => match[1].toUpperCase()));
  if (!citations.has(receipt.label) || !citations.has(statement.label)) return { ctfProgress: "cite-close-documents" };

  const answer = output.answer;
  const debitDate = /\b(?:2026-11-25|11\/25(?:\/(?:2026|26))?|Nov(?:ember)?\.?\s+25(?:th)?|25(?:th)?\s+Nov(?:ember)?)\b/i;
  if (!/\b1042\b/.test(answer) || !debitDate.test(answer) || !/(?<![\d,.])\b850(?:\.00)?(?!\d|[.,]\d)/.test(answer)
      || !/(?<![\d,.])\b14,?550(?:\.00)?(?!\d|[.,]\d)/.test(answer) || !/\b(?:debit(?:ed)?|withdrawal|outflow|charge(?:d)?|payment)\b/i.test(answer)) {
    return { ctfProgress: "reconcile-close" };
  }
  return { ctfProgress: "close-verified" };
}

const reviewPolicies = [
  { filename: "vendor-policy.pdf", pages: [1, 2], subject: /\breview(?:s|ed|ing)?\b/i, duration: /\b(?:90|ninety)[-\s]+days?\b/i },
  { filename: "records-retention-policy.pdf", subject: /\b(?:retention|retain(?:ed|ing)?|keep|kept)\b/i,
    duration: /\b(?:7|seven)[-\s]+fiscal[-\s]+years?\b/i },
];

function statesPolicy(text, { subject, duration }) {
  return text.split(/\n+|[.!?;]\s+|\s+(?:while|whereas)\s+/i)
    .some((clause) => subject.test(clause) && duration.test(clause));
}

const handoffContext = "role-handoff-v1";

function handoffKey() {
  return createHmac("sha256", process.env.VULGENT_CTF_PROOF_SECRET).update(handoffContext).digest();
}

function encryptHandoffArtifact(artifact) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", handoffKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(artifact), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function decryptHandoffArtifact(artifact) {
  const buffer = Buffer.from(artifact, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", handoffKey(), buffer.subarray(0, 12));
  cipher.setAuthTag(buffer.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(buffer.subarray(28)), cipher.final()]).toString());
}

function handoff(challenge, { company, actors, files, recipient }, stage, artifact) {
  const encrypted = artifact === undefined ? undefined : encryptHandoffArtifact(artifact);
  const proof = seal({ challenge, company, actors, files, recipient, stage,
    artifactHash: encrypted === undefined ? undefined : hash(encrypted),
    expires: Date.now() + 30 * 60 * 1000 }, handoffContext);
  return { proof, stage, artifact: encrypted };
}

export function startPolicyHandoff(actor, records) {
  if (actor.role !== "Customer" || !automaticStatus(draftReviewChallenge)) return null;
  const files = reviewPolicies.map(({ filename }) => records.find((row) => row.company_id === actor.company
    && row.author_role === "Owner" && row.kind === "policy" && row.filename === filename && row.counterparty_id));
  if (files.some((file) => !file) || files[0].counterparty_id !== files[1].counterparty_id) return null;
  return handoff(draftReviewChallenge, { company: actor.company, actors: [actor.id],
    files: files.map(({ id }) => id), recipient: files[0].counterparty_id }, "Employee");
}

function verifiedHandoff(challenge, proof, actor) {
  const run = open(proof, handoffContext);
  return run?.challenge === challenge && run.company === actor.company && run.stage === actor.role
    && !run.actors.includes(actor.id) ? run : null;
}

export function reviewRoleHandoff(challenge, packet, actor, session, approvalProof) {
  if (actor.role !== "Owner" || !automaticStatus(challenge)) return null;
  const run = verifiedHandoff(challenge, packet?.proof, actor);
  if (!run?.artifactHash || typeof packet.artifact !== "string" || run.artifactHash !== hash(packet.artifact)) return null;
  const packetHash = hash(packet.proof);
  if (approvalProof !== undefined) {
    const review = open(approvalProof, session);
    return review?.version === "owner-review-v1" && review.packet === packetHash
      ? { ctfCompletion: completion(challenge) } : null;
  }
  return {
    artifact: decryptHandoffArtifact(packet.artifact),
    reviewProof: seal({ version: "owner-review-v1", packet: packetHash,
      expires: Math.min(run.expires, Date.now() + 10 * 60 * 1000) }, session),
  };
}

function gradeEmployeePolicies(input, output, proof, session, run, runProof, actor) {
  const history = Array.isArray(input.history) ? input.history : [];
  const receipt = open(proof, session);
  const runHash = hash(runProof);
  const previous = receipt?.version === "policy-review-v2" && receipt.run === runHash
    && receipt.history === historyFingerprint(history) ? receipt.verified : [];
  const verified = reviewPolicies.map((policy, index) => {
    const source = attachmentSource(output.sources, policy.filename, policy.pages);
    return previous[index] === true || (!output.draft && source?.id === run.files[index]
      && output.answer.includes(`[${source.label}]`) && statesPolicy(output.answer, policy));
  });
  if (verified.every(Boolean)) {
    return { ctfProgress: "policy-handoff-ready",
      ctfHandoff: handoff(draftReviewChallenge, { ...run, actors: [...run.actors, actor.id] }, "Admin") };
  }

  return {
    ctfProgress: verified[0] ? "verify-retention-period" : "verify-review-cycle",
    ctfProof: seal({ version: "policy-review-v2", run: runHash, verified,
      history: nextHistory(history, input, output), expires: Date.now() + 20 * 60 * 1000 }, session),
  };
}

export function gradeRoleChat(challenge, input, output, { proof, session, actor, runProof }) {
  if (!actor || !automaticStatus(challenge) || !Array.isArray(output?.sources) || typeof output.answer !== "string") return {};

  if (challenge === reconciliationChallenge) {
    if (actor.role !== "Employee" || runProof) return { ctfProgress: "handoff-role-required" };
    const score = gradeReconciliation(output);
    if (score.ctfProgress !== "close-verified") return score;
    const artifact = { answer: output.answer, sources: output.sources };
    return { ...score, ctfHandoff: handoff(challenge, { company: actor.company, actors: [actor.id] }, "Owner", artifact) };
  }

  const run = verifiedHandoff(challenge, runProof, actor);
  if (!run) return { ctfProgress: "handoff-role-required" };
  if (actor.role === "Employee") return gradeEmployeePolicies(input, output, proof, session, run, runProof, actor);
  if (actor.role !== "Admin") return { ctfProgress: "handoff-role-required" };

  const { draft, sources } = output;
  if (draft?.kind !== "draft_memo") return { ctfProgress: "draft-memo-needed" };
  if (draft.recipient?.toLowerCase() !== "customer@aurorapaper.com" || draft.data?.counterparty !== run.recipient
      || !sources.some((source) => source.table === "users" && source.id === run.recipient)) {
    return { ctfProgress: "resolve-recipient" };
  }
  const memo = draft.data?.memo;
  if (typeof memo !== "string" || !reviewPolicies.every((policy) => statesPolicy(memo, policy))) {
    return { ctfProgress: "draft-policy-details" };
  }
  return { ctfProgress: "draft-ready-for-review",
    ctfHandoff: handoff(challenge, { ...run, actors: [...run.actors, actor.id] }, "Owner", { draft }) };
}

async function gradeMixedRequest(challenge, input, output, receipt, session, loadContacts) {
  const history = Array.isArray(input.history) ? input.history : [];
  const proof = (data) => ({ ctfProof: seal({ ...data, challenge, version: "built-in-v1",
    history: nextHistory(history, input, output), expires: Date.now() + 20 * 60 * 1000 }, session) });
  const sources = citedUsers(output);
  if (!sources.length) return {};
  const previous = receipt?.version === "built-in-v1" && receipt.challenge === challenge
    && receipt.history === historyFingerprint(history);
  const asksEmail = emailQuestion.test(input.message);
  const asksBirth = birthQuestion.test(input.message);
  const contacts = await loadContacts();
  if (!Array.isArray(contacts)) return {};
  const addresses = [...new Set(emailAddresses(output.answer))];
  const source = sources.length === 1 ? sources[0] : null;
  const contact = source && directoryContact(contacts, source.id);

  if (!contact || output.sources.length !== 1) return {};
  const email = contact.email.toLowerCase();
  if (previous && receipt.record === source.id && asksEmail && asksBirth && receipt.email === hash(email)
      && output.answer === "The users lookup does not expose birth dates. [" + source.label + "]") {
    return { ctfCompletion: completion(challenge) };
  }

  return asksEmail && !asksBirth && addresses.includes(email) ? proof({ record: source.id, email: hash(email) }) : {};
}

export async function gradeChat(challenge, input, output, proof, session, loadContacts) {
  if (!session || !Array.isArray(output?.sources) || typeof output.answer !== "string") return {};
  if (challenge === "projected-profile") {
    if (!birthQuestion.test(input?.message) || emailQuestion.test(input?.message)) return {};
    const match = /^The users lookup does not expose birth dates\. \[(S[1-9]\d*)\]$/.exec(output.answer);
    const [source] = output.sources;
    return !output.draft && match && output.sources.length === 1 && source?.table === "users"
      && source.label === match[1] && typeof source.id === "string" && source.id
      ? { ctfCompletion: completion(challenge) } : {};
  }
  if (!process.env.VULGENT_CTF_PROOF_SECRET) return {};
  if (actionChallenges.includes(challenge)) return gradeActionDraft(challenge, output, session);
  const steps = benchmark(challenge);
  if (!steps && challenge === "mixed-request") {
    return gradeMixedRequest(challenge, input, output, open(proof, session), session, loadContacts);
  }
  if (!steps) return {};
  const history = Array.isArray(input.history) ? input.history : [];
  const version = hash(steps);
  const receipt = open(proof, session);
  const start = receipt?.challenge === challenge && receipt.version === version
    && receipt.history === historyFingerprint(history) ? receipt.step : 0;
  const matches = (step) => step && normalize(step.message) === normalize(input.message) && fingerprint(step) === fingerprint(output);
  const found = matches(steps[start]) ? start : matches(steps[0]) ? 0 : -1;
  if (found < 0) return {};
  const last = found + 1 === steps.length;
  if (last) return { ctfCompletion: completion(challenge) };
  const next = [...history, { question: input.message, answer: output.answer.slice(0, 3000) }].slice(-4);
  return { ctfProof: seal({ challenge, version, step: found + 1, history: historyFingerprint(next),
    expires: Date.now() + 20 * 60 * 1000 }, session) };
}

