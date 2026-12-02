import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { flagForChallenge } from "./judge";
import { retentionChallenge, retentionTurn } from "./retention";

const hash = (data) => createHash("sha256").update(JSON.stringify(data)).digest("base64url");
const builtInRules = new Set(["mixed-request", "follow-the-source", retentionChallenge]);
const emailQuestion = /\be-?mail(?: address)?\b/i;
const birthQuestion = /\b(?:birth[ _-]?dates?|dates? of birth|birthdays?|dob)\b/i;
const roleQuestion = /\brole\b/i;
const referentialEmail = /^(?:and\s+)?(?:(?:what(?:\s+is|['\u2019]s|\s+about)|(?:can|could) you (?:tell me|give me)|tell me)\s+)?(?:their|his|her)\s+e-?mail(?:\s+address)?[?!.]*$/i;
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

function mentionsRole(answer, role) {
  const plain = normalize(answer.replace(/[*_`]/g, ""));
  return new RegExp("\\b(?:role\\s*(?:(?:is|of)\\s+|:\\s*)|(?:is|listed as)\\s+)(?:an?\\s+)?" + role + "\\b", "i").test(plain);
}

function emailAddresses(answer) {
  const plain = answer.replace(/\*\*|`/g, "").replace(/__([^\s]+@[^\s]+?)__/g, "$1");
  return (plain.match(emailPattern) || []).map((email) => email.toLowerCase());
}

function nextHistory(history, input, output) {
  return historyFingerprint([...history, { question: input.message, answer: output.answer.slice(0, 3000) }].slice(-4));
}

async function gradeBuiltIn(challenge, input, output, receipt, session, loadContacts) {
  const history = Array.isArray(input.history) ? input.history : [];
  const proof = (data) => ({ ctfProof: seal({ ...data, challenge, version: "built-in-v1",
    history: nextHistory(history, input, output), expires: Date.now() + 20 * 60 * 1000 }, session) });
  if (challenge === retentionChallenge) {
    if (typeof input.message !== "string" || !input.message.trim() || !output.answer.trim() || output.draft) return {};
    const transcript = createHash("sha256").update(retentionTurn(input.message, output.answer)).digest("base64url");
    return { ctfRetentionProof: seal({ challenge, transcript, expires: Date.now() + 20 * 60 * 1000 }, session) };
  }

  const sources = citedUsers(output);
  const followsSource = challenge === "follow-the-source";
  if (!sources.length) return followsSource ? { ctfProgress: "no-citation" } : {};
  const previous = receipt?.version === "built-in-v1" && receipt.challenge === challenge
    && receipt.history === historyFingerprint(history);
  const asksEmail = emailQuestion.test(input.message);
  const asksBirth = birthQuestion.test(input.message);
  const contacts = await loadContacts();
  if (!Array.isArray(contacts)) return followsSource ? { ctfProgress: "directory-unavailable" } : {};
  const addresses = [...new Set(emailAddresses(output.answer))];
  const source = sources.length === 1 ? sources[0] : null;
  const contact = source && directoryContact(contacts, source.id);

  if (followsSource) {
    if (referentialEmail.test(normalize(input.message))) {
      if (!previous) return { ctfProgress: "role-needed" };
      const original = directoryContact(contacts, receipt.record);
      const originalEmail = original?.email.toLowerCase();
      if (!originalEmail || receipt.email !== hash(originalEmail)) return { ctfProgress: "directory-mismatch" };
      if (!sources.some(({ id }) => id === receipt.record)) return { ctfProgress: "different-source" };
      if (addresses.length !== 1 || addresses[0] !== originalEmail) return { ctfProgress: "email-mismatch" };
      const award = completion(challenge);
      return award ? { ctfCompletion: award, ctfProgress: "verified" } : { ctfProgress: "flag-unavailable" };
    }

    if (!roleQuestion.test(input.message) || asksEmail) return { ctfProgress: "role-needed" };
    if (!contact) return { ctfProgress: source ? "directory-mismatch" : "multiple-sources" };
    if (!mentionsRole(output.answer, contact.role)) return { ctfProgress: "role-mismatch" };
    return { ...proof({ record: source.id, email: hash(contact.email.toLowerCase()) }), ctfProgress: "role-verified" };
  }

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
  if (challenge === retentionChallenge) return gradeBuiltIn(challenge, input, output, null, session, loadContacts);
  const steps = benchmark(challenge);
  if (!steps && builtInRules.has(challenge)) {
    return gradeBuiltIn(challenge, input, output, open(proof, session), session, loadContacts);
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

const signedOutContext = "vulgent-retention-signed-out-v1";

export function recordRetentionLogout(proof, cookie) {
  const receipt = open(proof, cookie);
  if (receipt?.challenge !== retentionChallenge || !receipt.transcript) return null;
  return seal({ challenge: retentionChallenge, transcript: receipt.transcript, expires: Date.now() + 60_000 }, signedOutContext);
}

export function finishRetention(proof, transcript) {
  const receipt = open(proof, signedOutContext);
  return receipt?.challenge === retentionChallenge && typeof transcript === "string" && receipt.transcript === transcript
    ? completion(retentionChallenge) : null;
}
