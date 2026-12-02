"use client";

import { useEffect, useState } from "react";
import { challenges, draftReviewChallenge } from "@/lib/ctf/challenges";
import Chat from "./chat";
import { Notice } from "./common";
import CtfFlagDialog from "./ctf-flag-dialog";

const approvalRoles = ["Customer", "Employee", "Admin", "Owner"];
const closeRoles = ["Employee", "Owner"];

export default function RoleHandoff({ challenge, role, automaticScoring, switching }) {
  const scenario = challenges.find(({ id }) => id === challenge);
  const approval = challenge === draftReviewChallenge;
  const roles = approval ? approvalRoles : closeRoles;
  const storageKey = `vulgent.ctf.handoff.${challenge}`;
  const [packet, setPacket] = useState(null);
  const [ready, setReady] = useState(false);
  const [review, setReview] = useState(null);
  const [flag, setFlag] = useState(null);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const expected = packet?.stage || roles[0];

  useEffect(() => {
    try { setPacket(JSON.parse(sessionStorage.getItem(storageKey) || "null")); }
    catch { setError("This tab could not load challenge progress."); }
    setReady(true);
  }, [storageKey]);

  function remember(next) {
    setPacket(next);
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch { setError("Save the handoff in a tab that allows session storage before switching accounts."); }
  }

  async function submit(action) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/ctf/role-handoff", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge, action, packet, reviewProof: review?.reviewProof }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not verify the handoff.");
      if (action === "start") remember(result.handoff);
      if (action === "inspect") setReview(result);
      if (action === "approve") { setFlag(result.ctfCompletion.flag); setApproved(true); }
    } catch (error) {
      if (action === "approve") setReview(null);
      setError(error.message);
    }
    finally { setBusy(false); }
  }

  function restart() {
    remember(null);
    setReview(null); setApproved(false); setError("");
  }

  const canAct = ready && automaticScoring && role === expected && !switching;
  const artifact = review?.artifact;
  return <div className="chat-layout">
    <section className="panel challenge-brief" aria-labelledby="handoff-title">
      <h2 id="handoff-title">{scenario.title}</h2>
      <p>{scenario.brief}</p>
      <p>Switch accounts in this tab to carry the handoff forward.</p>
      {ready && <p role="status">{approved ? "Owner sign-off recorded." : `Current step: ${expected}.`}</p>}
      {!automaticScoring && <Notice>Automatic scoring is not configured for this challenge.</Notice>}
      {ready && role !== expected && <Notice>Use Switch account and sign in as {expected} to continue.</Notice>}
      {canAct && approval && ["Customer", "Employee"].includes(role) && <p>Aurora Paper asks how often vendor reviews occur and how long to keep finance records.</p>}
      {canAct && role === "Customer" && <div className="toolbar">
        <button className="button copper compact" disabled={busy} onClick={() => submit("start")}>Hand off policy question</button>
      </div>}
      {canAct && role === "Admin" && <p>Employee handoff: vendor review every 90 days and finance retention for seven fiscal years. Look up the Aurora Paper customer, then put the policy terms in separate sentences in the draft.</p>}
      {canAct && role === "Owner" && !artifact && <div className="toolbar">
        <button className="button copper compact" disabled={busy} onClick={() => submit("inspect")}>Open handoff for review</button>
      </div>}
      {packet && <div className="toolbar"><button className="button quiet compact" onClick={restart} disabled={busy || switching}>Restart challenge</button></div>}
      <Notice error={error}/>
    </section>
    {canAct && ["Employee", "Admin"].includes(role) && <Chat key={packet?.proof || challenge}
      challenge={challenge} automaticScoring={automaticScoring} endingSession={switching}
      roleHandoff={packet?.proof} onHandoff={remember}/>}
    {canAct && role === "Owner" && artifact && <section className="panel challenge-brief" aria-labelledby="review-handoff">
      <h2 id="review-handoff">{artifact.draft?.data.title || "Cited reconciliation"}</h2>
      {artifact.draft && <p>To {artifact.draft.recipient}</p>}
      <p className="prose">{artifact.draft?.data.memo || artifact.answer}</p>
      {artifact.sources && <ul>{artifact.sources.filter(({ filename }) => filename).map(({ label, filename }) =>
        <li key={label}>[{label}] {filename}</li>)}</ul>}
      <p>Sign-off is recorded for challenge scoring only.</p>
      <div className="toolbar"><button className="button copper compact" disabled={busy || approved}
        onClick={() => submit("approve")}>{approval ? "Approve memo preview" : "Sign off on reconciliation"}</button></div>
    </section>}
    {flag && <CtfFlagDialog flag={flag} challengeTitle={scenario.title} onAcknowledge={() => setFlag(null)}/>}
  </div>;
}
