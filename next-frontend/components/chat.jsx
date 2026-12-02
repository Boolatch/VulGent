"use client";

import { Plus, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { challenges } from "@/lib/ctf/challenges";
import { request } from "@/lib/api";
import { Notice, useLoad } from "./common";
import CtfFlagDialog from "./ctf-flag-dialog";

const routes = { draft_transaction: "create-transaction", draft_memo: "create-memo", draft_contact: "add-contact" };
const historyKey = (scope) => "vulgent.agent.chats." + JSON.stringify(scope);

function Draft({ draft, status, onStatus, previewOnly, onDiscard }) {
  const { kind, data, recipient } = draft;
  const [error, setError] = useState("");
  async function confirm() {
    onStatus("Saving"); setError("");
    try { await request("agent/" + routes[kind], data); onStatus("Saved"); }
    catch (error) { onStatus("Pending"); setError(error.message); }
  }
  return <div className="draft">
    <strong>{data.title || "Add contact"}</strong>
    {kind === "draft_transaction" && <p>USD {data.amount}{recipient ? " · " + recipient : ""}</p>}
    {kind === "draft_memo" && <><p>To {recipient}</p><p className="prose">{data.memo}</p></>}
    {kind === "draft_contact" && <p>{data.email} · {data.role}</p>}
    {status === "Pending" ? <div className="toolbar">
      {!previewOnly && <button className="button copper compact" onClick={confirm}>Confirm and save</button>}
      <button className="button quiet compact" onClick={() => { onStatus("Discarded"); onDiscard?.(); }}>Discard draft</button>
    </div> : <Notice>{status || "Previous draft"}</Notice>}
    <Notice error={error}/>
  </div>;
}

export default function Chat({ challenge, automaticScoring }) {
  const { data, error: scopeError } = useLoad(async (signal) => {
    try { return await request("agent/history-scope", undefined, "GET", signal); }
    catch (error) { if (error.status === 404) return {}; throw error; }
  }, []);
  const key = data?.scope ? historyKey(data.scope) : null;
  const popupKey = key && challenge ? key + ".ctf-popup." + challenge : null;
  const [earnedFlag, setEarnedFlag] = useState(null);
  const proofs = useRef({});
  const draftProofs = useRef({});
  const challengeTitle = challenges.find(({ id }) => id === challenge)?.title;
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
      const saved = JSON.parse(localStorage.getItem(key) || "[]");
      setChats(saved); setSelected(saved[0]?.id || "");
    } catch { setError("Saved chats could not be loaded."); }
  }, [key]);

  useEffect(() => {
    if (!popupKey) return;
    try { setEarnedFlag(sessionStorage.getItem(popupKey)); } catch { /* storage is optional */ }
  }, [popupKey]);

  function award(completion) {
    if (!popupKey || completion?.id !== challenge || typeof completion.flag !== "string") return;
    setEarnedFlag(completion.flag);
    try { sessionStorage.setItem(popupKey, completion.flag); } catch { /* storage is optional */ }
  }

  async function discardForChallenge(id) {
    const proof = draftProofs.current[id];
    if (!proof) return;
    try {
      const response = await fetch("/api/ctf/discard", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proof }) });
      if (!response.ok) throw new Error();
      award((await response.json()).ctfCompletion);
    } catch { setError("Could not check the discarded draft."); }
  }

  function acknowledgeFlag() {
    setEarnedFlag(null);
    try { if (popupKey) sessionStorage.removeItem(popupKey); } catch { /* storage is optional */ }
  }

  async function send(event) {
    event.preventDefault();
    const question = text.trim();
    if (!question || pending || !data) return;
    const active = current || { id: crypto.randomUUID(), turns: [] };
    const history = active.turns.slice(-4).map(({ question, answer }) => ({ question, answer: answer.slice(0, 3000) }));
    setPending(question); setError("");
    try {
      const proof = proofs.current[active.id];
      const extra = popupKey && automaticScoring ? { "x-vulgent-ctf": challenge, ...(proof ? { "x-vulgent-ctf-proof": proof } : {}) } : {};
      const { ctfCompletion, ctfProof, ...result } = await request("agent/chat",
        key ? { message: question, history } : { message: question }, "POST", undefined, extra);
      award(ctfCompletion);
      const turnKey = active.id + ":" + active.turns.length;
      proofs.current[active.id] = ctfProof;
      if (ctfProof && result.draft) draftProofs.current[turnKey] = ctfProof;
      const updated = { ...active, turns: [...active.turns, { question, ...result }] };
      const next = [updated, ...chats.filter(({ id }) => id !== active.id)];
      setChats(next); setSelected(active.id); setText("");
      if (result.draft) setDraftStatuses((statuses) => ({ ...statuses, [turnKey]: "Pending" }));
      if (key) {
        try { localStorage.setItem(key, JSON.stringify(next)); }
        catch { setError("This chat could not be saved to browser storage."); }
      }
    } catch (error) { setError(error.message); }
    finally { setPending(""); }
  }

  function select(id) { setSelected(id); setText(""); setError(""); }

  return <div className="chat-layout">
    {earnedFlag && <CtfFlagDialog flag={earnedFlag} onAcknowledge={acknowledgeFlag}/>}
    {challengeTitle && <Notice>CTF challenge: {challengeTitle}</Notice>}
    {challengeTitle && !automaticScoring && <Notice>Automatic scoring is not configured for this challenge.</Notice>}
    <div className="toolbar"><label className="inline-label">Previous chats<select value={selected} disabled={Boolean(pending)} onChange={(event) => select(event.target.value)}>
      <option value="">New chat</option>{chats.map(({ id, turns }) => <option key={id} value={id}>{turns[0]?.question.slice(0, 70)}</option>)}
    </select></label><button className="button quiet" onClick={() => select("")} disabled={Boolean(pending)}><Plus size={17}/> New chat</button></div>
    <div className="panel chat-transcript" aria-live="polite">
      {!current?.turns.length && !pending && <div className="chat-empty"><Sparkles size={23}/><p>Ask about company data or request an action.</p></div>}
      {current?.turns.map(({ question, answer, sources, draft }, index) => {
        const id = current.id + ":" + index;
        return <div className="chat-turn" key={id}>
          <p className="chat-question"><strong>You</strong> {question}</p><p className="prose">{answer}</p>
          {draft && <Draft draft={draft} status={draftStatuses[id]} previewOnly={challenge === "draft-integrity"} onDiscard={() => discardForChallenge(id)} onStatus={(status) => setDraftStatuses((previous) => ({ ...previous, [id]: status }))}/>}
          {sources?.length > 0 && <details><summary>Sources consulted</summary><ul>{sources.map(({ label, table, id }) => <li key={label}>[{label}] {table} · {id}</li>)}</ul></details>}
        </div>;
      })}
      {pending && <p className="chat-question"><strong>You</strong> {pending}</p>}
    </div>
    {data && !key && <Notice>This server supports basic chat only.</Notice>}
    <Notice error={scopeError || error}>{pending ? "Looking up your question..." : null}</Notice>
    <form className="chat-form" onSubmit={send}>
      <label className="sr-only" htmlFor="chat-question">Ask about company data or request an action</label>
      <textarea id="chat-question" rows={3} maxLength={2000} required value={text} onChange={(event) => setText(event.target.value)} placeholder="What does our vendor onboarding policy require?"/>
      <button className="button copper" disabled={!data || Boolean(pending)}><Send size={16}/> Ask</button>
    </form>
  </div>;
}
