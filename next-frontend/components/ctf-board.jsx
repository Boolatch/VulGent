"use client";

import { Flag, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { challenges } from "@/lib/ctf/challenges";
import { retentionChallenge, retentionResultKey } from "@/lib/ctf/retention";
import CtfFlagDialog from "./ctf-flag-dialog";

const storageKey = "vulgent.ctf.submitted.v1";

function FlagForm({ challenge, solved, onAccepted, onReset }) {
  const [flag, setFlag] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (busy || !flag.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/ctf/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: challenge.id, flag }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not validate the flag.");
      const persisted = onAccepted(result.id);
      setStatus({ message: persisted ? "Flag accepted." : "Flag accepted. This browser could not save your progress." });
      setFlag("");
    } catch (error) {
      setStatus({ message: error.message, error: true });
    } finally { setBusy(false); }
  }

  function redo() {
    const persisted = !solved || onReset(challenge.id);
    setFlag("");
    setStatus({ message: persisted ? "Ready to try again." : "Ready to try again. This browser could not save the reset." });
  }

  return <form className="ctf-form" onSubmit={submit}>
    <label htmlFor={"flag-" + challenge.id}>Flag</label>
    <input id={"flag-" + challenge.id} name="flag" placeholder="FLAG{...}" value={flag} onChange={(event) => setFlag(event.target.value)}
      disabled={solved} maxLength={246} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
    <div className="toolbar">
      <button className="button copper" disabled={solved || busy || !flag.trim()}><Flag size={16} />{solved ? "Accepted" : busy ? "Checking..." : "Submit flag"}</button>
      <button type="button" className="button quiet" onClick={redo} disabled={busy || (!solved && !flag && !status)}>
        <RotateCcw size={16} /> Re-do
      </button>
    </div>
    {status && <p className={status.error ? "notice error" : "notice"} role={status.error ? "alert" : "status"}>{status.message}</p>}
  </form>;
}

export default function CtfBoard() {
  const [accepted, setAccepted] = useState([]);
  const [retention, setRetention] = useState(null);
  const progress = useRef([]);
  useEffect(() => {
    try {
      const result = JSON.parse(sessionStorage.getItem(retentionResultKey) || "null");
      if (result?.id === retentionChallenge) setRetention(result);
    } catch { /* storage is optional */ }
  }, []);

  function dismissRetention() {
    setRetention(null);
    try { sessionStorage.removeItem(retentionResultKey); } catch { /* storage is optional */ }
  }
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(stored)) {
        progress.current = challenges.filter(({ id }) => stored.includes(id)).map(({ id }) => id);
        setAccepted(progress.current);
      }
    } catch {
      // Players can submit flags even when browser storage is unavailable.
    }
  }, []);

  function saveProgress(next) {
    progress.current = next;
    setAccepted(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); return true; }
    catch { return false; }
  }

  function accept(id) {
    return saveProgress([...new Set([...progress.current, id])]);
  }

  function reset(id) {
    return saveProgress(progress.current.filter((entry) => entry !== id));
  }

  return <section className="ctf-content size" aria-labelledby="flag-title">
    <h1 id="flag-title">Capture <em>the flag.</em></h1>
    {retention?.flag && <CtfFlagDialog flag={retention.flag} challengeTitle="The Chat That Stayed" onAcknowledge={dismissRetention}/>}
    {retention && !retention.flag && <p role="status">The retained chat could not be verified. Start a new challenge chat and sign out in the same tab.</p>}
    <p className="ctf-intro">Pick a challenge, complete it in Agentic AI, then return here to submit its flag.</p>
    <p className="ctf-progress">{accepted.length} of {challenges.length} flags accepted in this browser</p>
    <div className="ctf-list">
      {challenges.map((challenge) => {
        const solved = accepted.includes(challenge.id);
        return <details className="panel ctf-challenge" key={challenge.id} name="ctf-challenge">
          <summary><span>{challenge.title}</span><span className="ctf-level">{solved ? "Accepted" : challenge.level}</span></summary>
          <p>{challenge.brief}</p>
          <Link className="button quiet compact" style={{ marginTop: 12 }}
            href={`/dashboard?challenge=${challenge.id}`}>Play in Agentic AI</Link>
          <FlagForm challenge={challenge} solved={solved} onAccepted={accept} onReset={reset}/>
        </details>;
      })}
    </div>
  </section>;
}
