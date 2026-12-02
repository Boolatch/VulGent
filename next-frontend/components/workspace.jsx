"use client";

import { retentionChallenge, retentionAttemptKey, retentionResultKey, retentionTurn } from "@/lib/ctf/retention";
import Link from "next/link";
import { Building2, FileText, Landmark, List, Settings, Shell, Sparkles, Users } from "lucide-react";
import { useState } from "react";
import { Notice, useLoad } from "./common";
import { useRouter } from "next/navigation";
import { request, workspace } from "@/lib/api";
import { Accounting, Correspondence, Transactions } from "./records";
import Chat from "./chat";

const sections = {
  accounts: ["Chart of Accounts", Landmark], transactions: ["Transactions", List],
  correspondence: ["Files and Memos", FileText], agent: ["Agentic AI", Sparkles],
  members: ["Admin Panel", Users], contacts: ["Customers and Vendors", Users],
  profile: ["Profile", Settings], company: ["Create Company", Building2],
};

function visibleSections(profile) {
  const role = profile.company_id ? profile.role : null;
  if (!role) return ["accounts", "profile", "company"];
  if (["Customer", "Vendor"].includes(role)) return ["transactions", "correspondence", "profile"];
  if (role === "Employee") return ["accounts", "contacts", "agent", "profile"];
  return ["accounts", "correspondence", "agent", "members", "profile"];
}

function CreateCompany({ onCreated }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function create(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      await workspace("company", { company_name: form.get("company") });
      onCreated();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <form className="panel stack narrow" onSubmit={create}>
    <label>Company name<input name="company" required/></label>
    <button className="button copper" disabled={busy}>Create company</button><Notice error={error}/>
  </form>;
}

function Members({ role, contacts, refresh }) {
  const employee = role === "Employee";
  const roles = [...(employee ? [] : ["Employee"]), "Customer", "Vendor", ...(role === "Owner" ? ["Admin"] : [])];
  const [status, setStatus] = useState({ busy: false, error: "" });
  async function submit(event) {
    event.preventDefault();
    const action = event.nativeEvent.submitter?.value;
    const data = new FormData(event.currentTarget);
    setStatus({ busy: true, error: "" });
    try {
      await workspace(employee ? "employee-contact" : "member", { action, member_email: data.get("email"), assigned_role: data.get("role") });
      refresh();
    } catch (error) { setStatus({ busy: false, error: error.message }); }
    finally { setStatus((state) => ({ ...state, busy: false })); }
  }
  return <>
    <form className="panel stack" onSubmit={submit}>
      <div className="form-grid"><label>Registered email<input name="email" type="email" required/></label>
        <label>Role<select name="role">{roles.map((name) => <option key={name}>{name}</option>)}</select></label></div>
      <div className="toolbar"><button className="button copper" value="add" disabled={status.busy}>Add member</button><button className="button quiet" value="remove" disabled={status.busy}>Remove member</button>
        {role === "Owner" && <button className="button quiet" value="change_role" disabled={status.busy}>Change role</button>}</div>
      <Notice error={status.error}/>
    </form>
    <h2>Directory</h2>
    {contacts === null ? <Notice>Loading directory...</Notice> : contacts.length ? <ul className="data-list">{contacts.map(({ id, email, role }) => <li key={id}><span>{email}</span><span className="tag">{role}</span></li>)}</ul> : <Notice>No members to display.</Notice>}
  </>;
}

function Profile({ profile, contacts }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const otherMembers = (contacts || []).filter((person) => person.role !== "Owner");
  const admins = otherMembers.filter((person) => person.role === "Admin");
  const mustTransfer = profile.role === "Owner" && otherMembers.length > 0;
  async function remove(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      await request("workspace/account", { confirmation: data.get("confirmation"), successor_id: data.get("successor") || null }, "DELETE");
      router.replace("/login");
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <>
    <dl className="panel profile"><dt>Role</dt><dd>{profile.role || "Personal account"}</dd>{profile.company_id && <><dt>Company ID</dt><dd>{profile.company_id}</dd></>}</dl>
    <details className="panel"><summary>Delete account</summary>
      {profile.role === "Owner" && contacts === null ? <Notice>Loading ownership information...</Notice> : mustTransfer && !admins.length ? <Notice>Promote an Employee to Admin before deleting the Owner account.</Notice> : <form onSubmit={remove} className="stack narrow">
        {mustTransfer && <label>Transfer ownership to<select name="successor" required><option value="">Select an Admin</option>{admins.map(({ id, email }) => <option key={id} value={id}>{email}</option>)}</select></label>}
        <label>Type DELETE to confirm<input name="confirmation" required pattern="DELETE" autoComplete="off"/></label>
        <button className="button danger" disabled={busy}>Permanently delete account</button><Notice error={error}/>
      </form>}
    </details>
  </>;
}

export default function Workspace({ initialSection = "accounts", ctfChallenge, automaticScoring }) {
  const router = useRouter();
  const [section, setSection] = useState(initialSection);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const profileResult = useLoad(async (signal) => {
    try { return await workspace("profile", {}, signal); }
    catch (error) {
      if (error.status === 401) router.replace(initialSection === "company" ? "/login?next=company" : ctfChallenge ? `/login?challenge=${encodeURIComponent(ctfChallenge)}` : "/login");
      throw error;
    }
  }, [revision, initialSection, ctfChallenge, router]);
  const profile = profileResult.data?.[0];
  const contacts = useLoad((signal) => profile?.company_id ? workspace("contacts", {}, signal) : Promise.resolve([]), [profile?.company_id, profile?.role, revision]);
  const available = profile ? visibleSections(profile) : [];
  const selected = available.includes(section) ? section : available[0];
  const role = profile?.role;
  const refresh = () => setRevision((value) => value + 1);
  const noCounterparty = !contacts.data?.some(({ role }) => ["Customer", "Vendor"].includes(role));

  async function signOut() {
    setSigningOut(true); setError("");
    let attempt;
    if (ctfChallenge === retentionChallenge) {
      try { attempt = JSON.parse(sessionStorage.getItem(retentionAttemptKey) || "null"); } catch { /* storage is optional */ }
    }
    try {
      const { ctfLogoutProof } = await request("auth/logout", {}, "POST", undefined,
        attempt?.proof ? { "x-vulgent-retention-proof": attempt.proof } : {});
      if (ctfChallenge !== retentionChallenge || !attempt) {
        router.replace("/login");
        return;
      }
      let completion;
      try {
        sessionStorage.removeItem(retentionAttemptKey);
        const chats = JSON.parse(localStorage.getItem(attempt.key) || "[]");
        const retained = chats.find(({ id }) => id === attempt.chatId)?.turns[attempt.turn];
        if (ctfLogoutProof && retained) {
          const bytes = new TextEncoder().encode(retentionTurn(retained.question, retained.answer));
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
          const transcript = btoa(String.fromCharCode(...digest)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
          const response = await fetch("/api/ctf/retention", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ proof: ctfLogoutProof, transcript }),
          });
          if (response.ok) completion = (await response.json()).ctfCompletion;
        }
        sessionStorage.setItem(retentionResultKey, JSON.stringify(completion || { id: retentionChallenge }));
      } catch { /* Sign-out already succeeded. */ }
      router.replace("/ctf");
    }
    catch (error) { setError(error.message); }
    finally { setSigningOut(false); }
  }

  return <div className="workspace-shell">
    <aside className="workspace-sidebar">
      <Link className="brand" href="/"><Shell size={23}/> VulGent</Link>
      <nav aria-label="Workspace">{available.map((key) => {
        const [title, Icon] = sections[key];
        const disabled = key === "correspondence" && ["Owner", "Admin"].includes(role) && noCounterparty;
        return <button key={key} disabled={disabled} title={disabled ? "Add a Customer or Vendor to enable Files and Memos." : undefined} aria-current={selected === key ? "page" : undefined} onClick={() => { setSection(key); setError(""); }}><Icon size={19}/>{title}</button>;
      })}</nav>
      <Link className="button quiet compact" href="/ctf">CTF challenges</Link>
      {profile && <div className="sidebar-foot"><span className="tag">{role || "Personal account"}</span><button className="button quiet compact" onClick={signOut} disabled={signingOut}>Sign out</button></div>}
    </aside>
    <main className="workspace-main">
      <Notice error={error || profileResult.error || contacts.error}/>
      {!profile && !profileResult.error && <Notice>{profileResult.data ? "This sign-in has no workspace profile." : "Loading workspace..."}</Notice>}
      {selected && <><header className="workspace-heading"><h1>{sections[selected][0]}</h1></header>
        {selected === "accounts" && <Accounting role={role} company={Boolean(profile.company_id)} contacts={contacts.data}/>}
        {selected === "transactions" && <Transactions role={role} contacts={contacts.data}/>}
        {selected === "correspondence" && <Correspondence role={role} contacts={contacts.data}/>}
        {selected === "agent" && <Chat key={ctfChallenge || "workspace"} challenge={ctfChallenge} automaticScoring={automaticScoring}/>}
        {["members", "contacts"].includes(selected) && <Members role={role} contacts={contacts.data} refresh={refresh}/>}
        {selected === "profile" && <Profile profile={profile} contacts={contacts.data}/>}
        {selected === "company" && <CreateCompany onCreated={() => { refresh(); setSection("accounts"); router.replace("/dashboard"); }}/>}
      </>}
    </main>
  </div>;
}
