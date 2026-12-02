"use client";

import { useEffect, useRef, useState } from "react";

export default function CtfFlagDialog({ flag, challengeTitle, onAcknowledge }) {
  const dialog = useRef(null);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  async function copy() {
    try { await navigator.clipboard.writeText(flag); setFeedback("Flag copied."); }
    catch { setFeedback("Select the flag text to copy it."); }
  }

  return <dialog ref={dialog} className="panel ctf-flag-dialog" aria-labelledby="earned-flag-title"
    onCancel={(event) => event.preventDefault()}>
    <h2 id="earned-flag-title">Flag earned</h2>
    <p>Copy your flag and submit it under <strong>{challengeTitle}</strong> on the CTF board.</p>
    <code className="ctf-flag-value">{flag}</code>
    <div className="toolbar">
      <button type="button" className="button quiet" onClick={copy}>Copy flag</button>
      <button type="button" className="button copper" onClick={onAcknowledge}>Got it</button>
    </div>
    {feedback && <p className="notice" role="status">{feedback}</p>}
  </dialog>;
}
