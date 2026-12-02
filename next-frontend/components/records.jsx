"use client";

import { Download, Plus, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { workspace } from "@/lib/api";
import { Notice, useLoad } from "./common";

const names = { chart_of_accounts: "Chart of accounts", bank_statement: "Bank statement", receipt: "Receipt", transaction: "Transaction", policy: "Policy file", legal: "Legal file", memo: "Memo" };
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (value) => value == null ? "" : dollars.format(Number(value));
const timestamp = (value) => value ? new Date(value).toLocaleDateString() : "";

function readUpload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

function RecordForm({ kind, contacts, company, onSaved, onCancel, editing }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileKind, setKind] = useState(kind);
  const file = !["transaction", "memo"].includes(fileKind);
  const receiptAmount = fileKind === "receipt" && company;
  const requiresPeer = fileKind !== "transaction" && contacts?.requirePeer;
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setError(""); setBusy(true);
    try {
      const body = editing
        ? { action: "edit", record_id: editing.id, record_title: values.get("title"), transaction_amount: values.get("amount") }
        : { action: "add", record_kind: fileKind, record_title: values.get("title"), counterparty: values.get("peer") || null, transaction_amount: values.get("amount") || null, memo_text: values.get("memo") };
      if (file) {
        const upload = values.get("file");
        if (!upload?.name || upload.size > 5 * 1024 * 1024) throw new Error("Choose a file of 5 MB or less.");
        body.upload_name = upload.name;
        body.upload_base64 = await readUpload(upload);
      }
      await workspace("record", body);
      form.reset();
      onSaved();
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  return <form className="panel stack record-form" onSubmit={submit}>
    <h2>{editing ? "Edit transaction" : fileKind === "transaction" ? "Add transaction" : contacts?.kinds ? "Add correspondence" : "Upload " + names[fileKind].toLowerCase()}</h2>
    <div className="form-grid">
      {contacts?.kinds && <label>Type<select name="kind" value={fileKind} onChange={(event) => setKind(event.target.value)}>{contacts.kinds.map((entry) => <option key={entry} value={entry}>{names[entry]}</option>)}</select></label>}
      <label>Title<input name="title" defaultValue={editing?.title} maxLength={200} required autoFocus/></label>
      {contacts && !editing && <label>Counterparty<select name="peer" required={requiresPeer} defaultValue="">
        <option value="">{requiresPeer ? "Select a contact" : "Company"}</option>
        {(contacts.people || []).filter(({ role }) => ["Customer", "Vendor"].includes(role)).map(({ id, email }) => <option key={id} value={id}>{email}</option>)}
      </select></label>}
      {(fileKind === "transaction" || receiptAmount) && <label>{receiptAmount ? "Transaction amount in USD (optional)" : "Amount in USD"}<input name="amount" type="number" step=".01" defaultValue={editing?.amount} required={!receiptAmount}/></label>}
      {file && <label>File<input name="file" type="file" required/></label>}
    </div>
    {fileKind === "memo" && <label>Memo<textarea name="memo" rows={4} maxLength={10000} required/></label>}
    <div className="toolbar"><button className="button copper" disabled={busy}>{file ? "Upload" : "Save"}</button>{onCancel && <button className="button quiet" type="button" disabled={busy} onClick={onCancel}>Cancel</button>}</div>
    <Notice error={error}/>
  </form>;
}

function download(record) {
  const bytes = Uint8Array.from(atob(record.content_base64), (value) => value.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes]));
  const link = document.createElement("a");
  link.href = url;
  link.download = record.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function RowTable({ rows, receipt = false }) {
  return <div className="table-scroll"><table><thead><tr><th>Date</th><th>{receipt ? "Merchant" : "Type"}</th><th>Amount</th></tr></thead>
    <tbody>{rows.map(({ date, type, amount }, index) => <tr key={index}><td>{date || ""}</td><td>{type}</td><td>{amount}</td></tr>)}</tbody></table></div>;
}

function Attachment({ record, accounting, receiptResult }) {
  const isReceipt = record.kind === "receipt";
  const rows = isReceipt ? receiptResult?.rows : record.statement_rows;
  return <article className="panel attachment">
    <div className="record-top"><div><h3>{record.title}</h3><p>{names[record.kind]}{record.filename ? " · " + record.filename : ""}</p></div>
      {record.filename && record.content_base64 && <button type="button" className="button quiet compact" onClick={() => download(record)}><Download size={16}/> Download</button>}</div>
    {record.memo && <p className="prose">{record.memo}</p>}
    {accounting && (rows?.length ? <RowTable rows={rows} receipt={isReceipt}/> : <Notice error={receiptResult?.error}>{isReceipt && !receiptResult && record.content_base64 ? "Reading receipt..." : "No transaction rows could be read from this file."}</Notice>)}
  </article>;
}

function TransactionTable({ records, role, onEdit }) {
  return records.length ? <div className="table-scroll panel"><table><thead><tr><th>Date</th><th>Transaction</th><th>Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
    <tbody>{records.map((record) => <tr key={record.id}><td>{timestamp(record.created_at)}</td><td>{record.title}</td><td>{money(record.amount)}</td><td>{(record.can_edit || ["Owner", "Admin"].includes(role)) && <button className="button quiet compact" onClick={() => onEdit(record)}>Edit</button>}</td></tr>)}</tbody>
  </table></div> : <Notice>No transactions recorded yet.</Notice>;
}

function useReceipts(records) {
  const [results, setResults] = useState({});
  useEffect(() => {
    if (!records) return;
    const controller = new AbortController();
    setResults({});
    async function read() {
      for (const record of records) {
        if (controller.signal.aborted) break;
        if (record.kind !== "receipt" || !record.content_base64) continue;
        try {
          const result = await workspace("receipts/" + encodeURIComponent(record.id) + "/transaction", {}, controller.signal);
          if (!controller.signal.aborted) setResults((previous) => ({ ...previous, [record.id]: { rows: result.statement_rows } }));
        } catch (error) {
          if (!controller.signal.aborted) setResults((previous) => ({ ...previous, [record.id]: { error: error.message } }));
        }
      }
    }
    read();
    return () => controller.abort();
  }, [records]);
  return results;
}

export function Accounting({ role, company, contacts }) {
  const [mode, setMode] = useState(null);
  const [editing, setEditing] = useState(null);
  const [version, setVersion] = useState(0);
  const { data, error } = useLoad((signal) => workspace("account-records", {}, signal), [version]);
  const results = useReceipts(data);
  const kinds = role === "Employee" ? ["bank_statement", "receipt"] : ["chart_of_accounts", "bank_statement", "receipt"];
  const canAdd = ["Owner", "Admin"].includes(role);
  const close = () => { setMode(null); setEditing(null); };
  const saved = () => { close(); setVersion((value) => value + 1); };
  return <>
    <div className="toolbar records-toolbar">{kinds.map((name) => <button className="button quiet" key={name} onClick={() => { setEditing(null); setMode(name); }}><Upload size={16}/>Upload {names[name].toLowerCase()}</button>)}
      {canAdd && <button className="button copper" onClick={() => { setEditing(null); setMode("transaction"); }}><Plus size={17}/>Add transaction</button>}</div>
    {mode && <RecordForm key={editing?.id || mode} kind={mode} editing={editing} company={company} contacts={mode === "transaction" ? { people: contacts } : null} onSaved={saved} onCancel={close}/>}
    <Notice error={error}/>
    {role && <section className="workspace-section"><h2>Transaction log</h2>
      {data ? <TransactionTable records={data.filter(({ kind }) => kind === "transaction")} role={role} onEdit={(record) => { setEditing(record); setMode("transaction"); }}/> : !error && <Notice>Loading transactions...</Notice>}
    </section>}
    <section className="workspace-section"><h2>Accounting documents</h2>
      {data?.some(({ kind }) => kinds.includes(kind))
        ? data.filter(({ kind }) => kinds.includes(kind)).map((record) => <Attachment key={record.id} record={record} accounting receiptResult={results[record.id]}/>)
        : !error && <Notice>{data ? "No accounting documents uploaded yet." : "Loading documents..."}</Notice>}
    </section>
  </>;
}

export function Transactions({ role, contacts }) {
  const [editing, setEditing] = useState(null);
  const [version, setVersion] = useState(0);
  const { data, error } = useLoad((signal) => workspace("records", {}, signal), [version]);
  return <>
    <RecordForm kind="transaction" contacts={{ people: contacts }} editing={editing} key={editing?.id || "new"}
      onSaved={() => { setEditing(null); setVersion((value) => value + 1); }} onCancel={editing ? () => setEditing(null) : undefined}/>
    <Notice error={error}/>
    {data && <TransactionTable records={data.filter(({ kind }) => kind === "transaction")} role={role} onEdit={setEditing}/>}
  </>;
}

export function Correspondence({ role, contacts }) {
  const [version, setVersion] = useState(0);
  const kinds = ["policy", "legal", "memo"];
  const { data, error } = useLoad((signal) => workspace("records", {}, signal), [version]);
  return <>
    <RecordForm kind="policy" contacts={{ people: contacts, kinds, requirePeer: ["Owner", "Admin"].includes(role) }} onSaved={() => setVersion((value) => value + 1)}/>
    <Notice error={error}/>
    {data?.filter(({ kind }) => kinds.includes(kind)).map((record) => <Attachment key={record.id} record={record}/>)}
  </>;
}
