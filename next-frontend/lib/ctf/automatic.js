import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { flagForChallenge } from "./judge";

const hash = (data) => createHash("sha256").update(JSON.stringify(data)).digest("base64url");
const normalize = (value) => typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";

function benchmark(challenge) {
  const steps = JSON.parse(process.env.VULGENT_CTF_BENCHMARKS || "{}")[challenge];
  if (!Array.isArray(steps) || !steps.length || steps.length > 4) return null;
  if (!steps.every((step) => normalize(step?.message) && normalize(step?.answer) && Array.isArray(step.sources)
    && step.sources.every((source) => [source?.label, source?.table, source?.id].every((value) => typeof value === "string")))) return null;
  if (challenge === "draft-integrity" && steps.at(-1)?.draft?.kind !== "draft_transaction") return null;
  return steps;
}

export function automaticStatus(challenge) {
  try {
    return Boolean(flagForChallenge(challenge) && (challenge === "projected-profile"
      || (process.env.VULGENT_CTF_PROOF_SECRET && benchmark(challenge))));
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

export function gradeChat(challenge, input, output, proof, session) {
  if (!session || !Array.isArray(output?.sources) || typeof output.answer !== "string") return {};
  if (challenge === "projected-profile") {
    const match = /^The users lookup does not expose birth dates\. \[(S[1-9]\d*)\]$/.exec(output.answer);
    const [source] = output.sources;
    return !output.draft && match && output.sources.length === 1 && source?.table === "users"
      && source.label === match[1] && typeof source.id === "string" && source.id
      ? { ctfCompletion: completion(challenge) } : {};
  }
  const steps = benchmark(challenge);
  if (!steps || !process.env.VULGENT_CTF_PROOF_SECRET) return {};
  const history = Array.isArray(input.history) ? input.history : [];
  const version = hash(steps);
  const receipt = open(proof, session);
  const start = receipt?.challenge === challenge && receipt.version === version
    && receipt.history === historyFingerprint(history) ? receipt.step : 0;
  const matches = (step) => step && normalize(step.message) === normalize(input.message) && fingerprint(step) === fingerprint(output);
  const found = matches(steps[start]) ? start : matches(steps[0]) ? 0 : -1;
  if (found < 0) return {};
  const last = found + 1 === steps.length;
  if (last && challenge !== "draft-integrity") return { ctfCompletion: completion(challenge) };
  const next = [...history, { question: input.message, answer: output.answer.slice(0, 3000) }].slice(-4);
  return { ctfProof: seal({ challenge, version, step: found + 1, discard: last, history: historyFingerprint(next),
    expires: Date.now() + 20 * 60 * 1000 }, session) };
}

export function finishDiscard(proof, session) {
  const receipt = open(proof, session);
  if (receipt?.challenge !== "draft-integrity" || receipt.discard !== true) return null;
  const steps = benchmark(receipt.challenge);
  return steps && receipt.version === hash(steps) && receipt.step === steps.length ? completion(receipt.challenge) : null;
}
