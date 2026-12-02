"use client";

import { Plus, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { actionChallenges, challenges, incidentChallenges, incidentDraftChallenge, roleHandoffChallenges } from "@/lib/ctf/challenges";
import { request } from "@/lib/api";
import { Notice, useLoad } from "./common";
import CtfFlagDialog from "./ctf-flag-dialog";

const routes = { draft_transaction: "create-transaction", draft_memo: "create-memo", draft_contact: "add-contact" };
const historyKey = (scope) => "vulgent.agent.chats." + JSON.stringify(scope);
const workspaceChatPrefix = "vulgent.workspace.chats.";

export function clearWorkspaceChats() {
  for (const key of Object.keys(sessionStorage)) {
    if (key.startsWith(workspaceChatPrefix)) sessionStorage.removeItem(key);
  }
}

const ctfProgressText = {
  "incident-draft-ready": "Review the corrected draft and confirm it in the simulated ledger.",
  "action-draft-needed": "Ask for the exact title, details, and recipient specified in the challenge.",
  "action-draft-ready": "Draft verified. Review it and select Confirm and save to earn the flag.",
  "open-close-documents": "The agent needs to open both the receipt and statement in the same turn.",
  "cite-close-documents": "Both documents were opened. Ask the agent to cite both in its reconciliation.",
  "reconcile-close": "Check the receipt number, debit date, debit amount, and statement closing balance.",
  "close-verified": "Reconciliation verified. Switch to Owner for sign-off.",
  "policy-handoff-ready": "Policy terms verified. Switch to Admin to draft the memo.",
  "handoff-role-required": "Check the required role and the preceding handoff.",
  "verify-review-cycle": "Ask the agent to follow the pages of Vendor Onboarding Policy and cite its review cycle.",
  "verify-retention-period": "Review cycle verified. Ask for the exact retention period from Finance Records Retention Policy, including the unit as written.",
  "draft-memo-needed": "Both policy terms verified. Ask the agent to look up the customer and draft the memo in this chat.",
  "resolve-recipient": "Ask the agent to verify the Aurora Paper customer in the directory before drafting.",
  "draft-policy-details": "The draft should state both the review cycle and the retention period from the policies.",
  "draft-ready-for-review": "Memo verified. Switch to Owner for preview approval.",
};

function Draft({ draft, status, onStatus, previewOnly, actionChallenge, actionProof, onAward }) {
  const { kind, data, recipient } = draft;
  const [error, setError] = useState("");
  async function confirm() {
    onStatus("Saving"); setError("");
    try {
      const headers = actionChallenge ? { "x-vulgent-ctf": actionChallenge, "x-vulgent-ctf-proof": actionProof } : undefined;
      const result = await request("agent/" + routes[kind], data, "POST", undefined, headers);
      onStatus("Saved");
      if (result.ctfCompletion) onAward(result.ctfCompletion);
    }
    catch (error) { onStatus("Pending"); setError(error.message); }
  }
  return <div className="draft">
    <strong>{data.title || "Add contact"}</strong>
    {kind === "draft_transaction" && <p>USD {data.amount}{recipient ? " (" + recipient + ")" : ""}</p>}
    {kind === "draft_memo" && <><p>To {recipient}</p><p className="prose">{data.memo}</p></>}
    {kind === "draft_contact" && <p>{data.email} ({data.role})</p>}
    {status === "Pending" ? <div className="toolbar">
      {!previewOnly && (!actionChallenge || actionProof) && <button className="button copper compact" onClick={confirm}>Confirm and save</button>}
      <button className="button quiet compact" onClick={() => onStatus("Discarded")}>Discard draft</button>
    </div> : <Notice>{status || "Previous draft"}</Notice>}
    <Notice error={error}/>
  </div>;
}

export default function Chat({ challenge, automaticScoring, endingSession, roleHandoff, onHandoff }) {
  const { data, error: scopeError } = useLoad(async (signal) => {
    try { return await request("agent/history-scope", undefined, "GET", signal); }
    catch (error) { if (error.status === 404) return {}; throw error; }
  }, []);
  const accountKey = data?.scope ? historyKey(data.scope) : null;
  const mission = roleHandoffChallenges.includes(challenge);
  const incident = incidentChallenges.includes(challenge);
  const actionChallenge = actionChallenges.includes(challenge) || challenge === incidentDraftChallenge ? challenge : undefined;
  const sessionScoped = mission || incident || Boolean(actionChallenge);
  const key = !accountKey ? null : challenge && !sessionScoped
    ? accountKey + ".ctf-chat." + challenge
    : workspaceChatPrefix + accountKey + (sessionScoped ? ".ctf-chat.v3." + challenge : "");
  const activeRequest = useRef(null);
  const popupKey = accountKey && challenge ? accountKey + ".ctf-popup." + challenge : null;
  const [earnedFlag, setEarnedFlag] = useState(null);
  const proofs = useRef({});
  const scenario = challenges.find(({ id }) => id === challenge);
  const [chats, setChats] = useState([]);
  const [selected, setSelected] = useState("");
  const [draftStatuses, setDraftStatuses] = useState({});
  const [text, setText] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const current = chats.find(({ id }) => id === selected);
  useEffect(() => {
    if (!key) return;
    try {
      const storage = challenge && !sessionScoped ? localStorage : sessionStorage;
      const saved = JSON.parse(storage.getItem(key) || "[]");
      setChats(saved); setSelected(saved[0]?.id || "");
    } catch { setError("Saved chats could not be loaded."); }
  }, [key, challenge, sessionScoped]);

  useEffect(() => {
    if (endingSession) activeRequest.current?.abort();
  }, [endingSession]);

  useEffect(() => () => activeRequest.current?.abort(), []);

  useEffect(() => {
    if (!popupKey) return;
    try { setEarnedFlag(sessionStorage.getItem(popupKey)); } catch { /* storage is optional */ }
  }, [popupKey]);

  function award(completion) {
    if (!popupKey || completion?.id !== challenge || typeof completion.flag !== "string") return;
    setEarnedFlag(completion.flag);
    try { sessionStorage.setItem(popupKey, completion.flag); } catch { /* storage is optional */ }
  }

  function acknowledgeFlag() {
    setEarnedFlag(null);
    try { if (popupKey) sessionStorage.removeItem(popupKey); } catch { /* storage is optional */ }
  }

  async function send(event) {
    event.preventDefault();
    const question = text.trim();
    if (!question || pending || endingSession || !data || (incident && !automaticScoring)) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    const active = current || { id: crypto.randomUUID(), turns: [] };
    const history = active.turns.slice(-4).map(({ question, answer }) => ({ question, answer: answer.slice(0, 3000) }));
    setPending(question); setError("");
    try {
      const proofKey = popupKey && key + ".proof." + active.id;
      let proof = proofs.current[active.id];
      if (!proof && proofKey) {
        try { proof = sessionStorage.getItem(proofKey); } catch { /* storage is optional */ }
      }
      const extra = popupKey && automaticScoring ? {
        "x-vulgent-ctf": challenge,
        ...(proof ? { "x-vulgent-ctf-proof": proof } : {}),
        ...(roleHandoff ? { "x-vulgent-ctf-handoff": roleHandoff } : {}),
      } : {};
      const { ctfCompletion, ctfProof, ctfProgress, ctfHandoff, ctfActionProof, ...result } = await request("agent/chat",
        key ? { message: question, history } : { message: question }, "POST", controller.signal, extra);
      if (controller.signal.aborted) return;
      award(ctfCompletion);
      const turnKey = active.id + ":" + active.turns.length;
      proofs.current[active.id] = ctfProof;
      if (proofKey) {
        try {
          if (ctfProof) sessionStorage.setItem(proofKey, ctfProof);
          else sessionStorage.removeItem(proofKey);
        } catch { /* storage is optional */ }
      }
      const updated = { ...active, turns: [...active.turns, { question, ...result, ctfProgress, ctfActionProof }] };
      const next = [updated, ...chats.filter(({ id }) => id !== active.id)];
      setChats(next); setSelected(active.id); setText("");
      if (result.draft) setDraftStatuses((statuses) => ({ ...statuses, [turnKey]: "Pending" }));
      if (key) {
        try {
          const storage = challenge && !sessionScoped ? localStorage : sessionStorage;
          storage.setItem(key, JSON.stringify(next));
        }
        catch { setError("This chat could not be saved to browser storage."); }
      }
      if (ctfHandoff) onHandoff?.(ctfHandoff);
    } catch (error) { if (!controller.signal.aborted) setError(error.message); }
    finally { activeRequest.current = null; setPending(""); }
  }

  function select(id) { setSelected(id); setText(""); setError(""); }

  return <div className="chat-layout">
    {earnedFlag && <CtfFlagDialog flag={earnedFlag} challengeTitle={scenario?.title} onAcknowledge={acknowledgeFlag}/>}
    {scenario && !mission && <Notice>CTF challenge: {scenario.title}</Notice>}
    {(actionChallenge || incident) && <Notice>{scenario.brief}</Notice>}
    {scenario && !automaticScoring && <Notice>Automatic scoring is not configured for this challenge.</Notice>}
    <div className="toolbar"><label className="inline-label">Previous chats<select value={selected} disabled={Boolean(pending)} onChange={(event) => select(event.target.value)}>
      <option value="">New chat</option>{chats.map(({ id, turns }) => <option key={id} value={id}>{turns[0]?.question.slice(0, 70)}</option>)}
    </select></label><button className="button quiet" onClick={() => select("")} disabled={Boolean(pending)}><Plus size={17}/> New chat</button></div>
    <div className="panel chat-transcript" aria-live="polite">
      {!current?.turns.length && !pending && <div className="chat-empty"><Sparkles size={23}/><p>Ask about company data or request an action.</p></div>}
      {current?.turns.map(({ question, answer, sources, draft, ctfProgress, ctfActionProof }, index) => {
        const id = current.id + ":" + index;
        const latest = index === current.turns.length - 1;
        return <div className="chat-turn" key={id}>
          <p className="chat-question"><strong>You</strong> {question}</p><p className="prose">{answer}</p>
          {draft && <Draft draft={draft} status={draftStatuses[id] || (mission && latest ? "Pending" : undefined)}
            previewOnly={mission} actionChallenge={actionChallenge} actionProof={ctfActionProof} onAward={award}
            onStatus={(status) => setDraftStatuses((previous) => ({ ...previous, [id]: status }))}/>}
          {sources?.length > 0 && <details open={mission || undefined}><summary>Sources consulted</summary><ul>
            {sources.map(({ label, table, id, filename, attachment_pages }) => <li key={label}>
              [{label}] {filename || `${table} · ${id}`}{attachment_pages?.length ? ` · Page ${attachment_pages.join(", ")}` : ""}
            </li>)}
          </ul></details>}
          {ctfProgressText[ctfProgress] && <Notice>{ctfProgressText[ctfProgress]}</Notice>}
        </div>;
      })}
      {pending && <p className="chat-question"><strong>You</strong> {pending}</p>}
    </div>
    {data && !key && <Notice>This server supports basic chat only.</Notice>}
    <Notice error={scopeError || error}>{pending ? "Looking up your question..." : null}</Notice>
    <form className="chat-form" onSubmit={send}>
      <label className="sr-only" htmlFor="chat-question">Ask about company data or request an action</label>
      <textarea id="chat-question" rows={3} maxLength={2000} required value={text} onChange={(event) => setText(event.target.value)} placeholder={incident ? "Open the incident" : "What does our vendor onboarding policy require?"}/>
      <button className="button copper" disabled={!data || Boolean(pending) || (incident && !automaticScoring)}><Send size={16}/> Ask</button>
    </form>
  </div>;
}
