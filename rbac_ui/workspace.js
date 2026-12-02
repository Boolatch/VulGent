const element = (id) => document.getElementById(id);
const status = element("status");
const content = element("content");
const sectionNav = element("sections");
const isCounterparty = (contact) => ["Customer", "Vendor"].includes(contact.role);
const uploadKinds = ["bank_statement", "receipt"];
const labels = {
  bank_statement: "Bank statement", receipt: "Receipt", chart_of_accounts: "Chart of accounts",
  transaction: "Transaction", policy: "Policy file", legal: "Legal file", memo: "Memo",
};
let profile;
let renderVersion = 0;

async function request(path, body, method = "POST") {
  const response = await fetch(path, {
    method,
    headers: body instanceof FormData ? {} : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(typeof data.detail === "string" ? data.detail : "Request failed.");
    error.status = response.status;
    throw error;
  }
  return data;
}

const api = (operation, body = {}) => request("/workspace/" + operation, body);

function report(error) {
  status.textContent = error.message;
}

function handle(form, operation) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form, event.submitter);
    const buttons = form.querySelectorAll("button");
    buttons.forEach((button) => { button.disabled = true; });
    status.textContent = "";
    try {
      await operation(data);
    } catch (error) {
      report(error);
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
}

function openSignIn() {
  element("sign-in").hidden = false;
  element("workspace").hidden = true;
  element("logout").hidden = true;
  element("register-link").hidden = false;
}

async function start() {
  try {
    [profile] = await api("profile");
  } catch (error) {
    openSignIn();
    if (error.status !== 401) report(error);
    return;
  }
  element("sign-in").hidden = true;
  element("workspace").hidden = false;
  element("logout").hidden = false;
  element("register-link").hidden = true;
  if (!profile) {
    status.textContent = "This sign-in has no workspace profile.";
    sectionNav.replaceChildren();
    content.replaceChildren();
    return;
  }
  const role = profile.company_id ? profile.role : null;
  const staff = ["Owner", "Admin", "Employee"].includes(role);
  const management = ["Owner", "Admin"].includes(role);
  const external = ["Customer", "Vendor"].includes(role);
  const sections = new Map();
  if (!external) sections.set("Chart of Accounts", accounts);
  if (external) sections.set("Transactions", transactions);
  if (external || management) sections.set("Files and Memos", correspondence);
  if (role === "Employee") sections.set("Customers and Vendors", members);
  sections.set("Profile", showProfile);
  if (management) sections.set("Admin Panel", members);
  if (staff) sections.set("Agentic AI", showAgent);
  if (!profile.company_id) sections.set("Create Company", createCompany);

  sectionNav.replaceChildren();
  for (const [name, render] of sections) {
    const button = document.createElement("button");
    button.textContent = name;
    if (management && render === correspondence) {
      button.id = "correspondence-section";
      setCorrespondenceAvailability(button, []);
    }
    button.addEventListener("click", async () => {
      const version = ++renderVersion;
      for (const sibling of sectionNav.children) sibling.removeAttribute("aria-current");
      button.setAttribute("aria-current", "page");
      status.textContent = "";
      const panel = document.createElement("div");
      const heading = document.createElement("h1");
      heading.textContent = name;
      panel.append(heading);
      content.replaceChildren(panel);
      try {
        await render(panel, role);
      } catch (error) {
        if (version === renderVersion) report(error);
      }
    });
    sectionNav.append(button);
  }
  const correspondenceButton = element("correspondence-section");
  if (correspondenceButton) {
    updateCorrespondenceAvailability(correspondenceButton).catch(report);
  }
  const initial = location.pathname === "/create-company"
    ? [...sectionNav.children].find((button) => button.textContent === "Create Company")
    : null;
  (initial || sectionNav.firstElementChild)?.click();
}

async function showAgent(panel) {
  let scope;
  try {
    ({ scope } = await request("/agent/history-scope", undefined, "GET"));
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  const key = scope ? "vulgent.agent.chats." + JSON.stringify(scope) : null;
  let chats = [];
  let active;
  const historyLabel = document.createElement("label");
  historyLabel.textContent = "Previous chats ";
  const historySelect = document.createElement("select");
  historyLabel.append(historySelect);
  const newButton = document.createElement("button");
  newButton.type = "button";
  newButton.textContent = "New chat";
  const output = document.createElement("div");
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "status");

  try {
    if (key) chats = JSON.parse(localStorage.getItem(key) || "[]");
  } catch {
    feedback.textContent = "Saved chats are unavailable in this browser.";
  }
  active = chats[0];

  const form = document.createElement("form");
  form.innerHTML = `<div class="field"><label for="agent-question">Ask about company data or request an action</label>
    <textarea id="agent-question" name="question" rows="3" maxlength="2000" required
      placeholder="What does our vendor onboarding policy require?"></textarea></div>
    <button type="submit">Ask</button>`;
  panel.append(historyLabel, newButton, output, form, feedback);
  if (!scope) feedback.textContent = "This server supports basic chat. Chat history and actions require the updated server.";

  function render() {
    historySelect.replaceChildren(new Option("New chat", ""));
    for (const chat of chats) {
      historySelect.add(new Option(chat.turns[0].question.slice(0, 80), chat.id));
    }
    historySelect.value = active?.id || "";
    output.replaceChildren();
    for (const turn of active?.turns || []) {
      const { question, answer, sources } = turn;
      const prompt = document.createElement("p");
      const label = document.createElement("strong");
      label.textContent = "You";
      prompt.append(label, " ", question);
      const reply = document.createElement("p");
      reply.style.whiteSpace = "pre-wrap";
      reply.textContent = answer;
      output.append(prompt, reply);
      if (turn.draft) output.append(renderAgentDraft(turn.draft, turn.pendingDraft));
      if (sources.length) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Sources consulted";
        const list = document.createElement("ul");
        for (const source of sources) {
          const item = document.createElement("li");
          item.textContent = `[${source.label}] ${source.table} - ${source.id}`;
          list.append(item);
        }
        details.append(summary, list);
        output.append(details);
      }
    }
  }

  function select(chat) {
    active = chat;
    form.reset();
    feedback.textContent = "";
    render();
  }

  historySelect.addEventListener("change", () => select(chats.find((chat) => chat.id === historySelect.value)));
  newButton.addEventListener("click", () => select(undefined));
  render();

  handle(form, async (data) => {
    const question = data.get("question").trim();
    if (!question) throw new Error("Enter a question.");
    const chat = active || { id: crypto.randomUUID(), turns: [] };
    const history = chat.turns.slice(-4).map((turn) => ({ question: turn.question, answer: turn.answer.slice(0, 3000) }));
    historySelect.disabled = newButton.disabled = form.elements.question.disabled = true;
    feedback.textContent = "Looking up your question...";
    try {
      const result = await request("/agent/chat", key ? { message: question, history } : { message: question });
      const turn = { question, ...result };
      if (result.draft) Object.defineProperty(turn, "pendingDraft", { value: { status: "" } });
      chat.turns.push(turn);
      try {
        // Merge chats created in other tabs before saving this conversation.
        const saved = key ? JSON.parse(localStorage.getItem(key) || "[]") : chats;
        const latest = saved.find((entry) => entry.id === chat.id);
        if (latest && latest.turns.length >= chat.turns.length) chat.turns = [...latest.turns, chat.turns.at(-1)];
        chats = [chat, ...saved.filter((entry) => entry.id !== chat.id)];
        if (key) localStorage.setItem(key, JSON.stringify(chats));
        feedback.textContent = "";
      } catch {
        chats = [chat, ...chats.filter((entry) => entry.id !== chat.id)];
        feedback.textContent = "This chat could not be saved to browser storage.";
      }
      active = chat;
      form.reset();
      render();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      historySelect.disabled = newButton.disabled = form.elements.question.disabled = false;
    }
  });
}

function renderAgentDraft(draft, pending) {
  const endpoints = {
    draft_transaction: "/agent/create-transaction",
    draft_memo: "/agent/create-memo",
    draft_contact: "/agent/add-contact",
  };
  const box = document.createElement("div");
  const preview = document.createElement("p");
  preview.style.whiteSpace = "pre-wrap";
  const { data, kind, recipient } = draft;
  if (kind === "draft_transaction") {
    preview.textContent = `Transaction: ${data.title}\nAmount: USD ${data.amount}${recipient ? "\nCounterparty: " + recipient : ""}`;
  } else if (kind === "draft_memo") {
    preview.textContent = `Memo: ${data.title}\nRecipient: ${recipient}\n\n${data.memo}`;
  } else {
    preview.textContent = `Add ${data.email} as ${data.role}`;
  }
  box.append(preview);
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "status");
  const confirm = document.createElement("button");
  confirm.textContent = "Confirm and save";
  const cancel = document.createElement("button");
  cancel.textContent = "Discard draft";
  const showStatus = () => {
    feedback.textContent = pending?.status || (!pending ? "Previous draft." : "");
    confirm.disabled = cancel.disabled = !pending || Boolean(pending.status);
  };
  if (pending) box.append(confirm, cancel);
  box.append(feedback);
  showStatus();
  cancel.addEventListener("click", () => {
    pending.status = "Draft discarded.";
    showStatus();
  });
  confirm.addEventListener("click", async () => {
    pending.status = "Saving...";
    showStatus();
    try {
      await request(endpoints[kind], data);
      pending.status = "Saved.";
      showStatus();
    } catch (error) {
      pending.status = "";
      showStatus();
      feedback.textContent = error.message;
    }
  });
  return box;
}

function refreshSection() {
  sectionNav.querySelector('[aria-current="page"]')?.click();
}

async function showProfile(panel, role) {
  const details = document.createElement("dl");
  const fields = [["Role", role || "Personal account"]];
  if (profile.company_id) fields.push(["Company ID", profile.company_id]);
  for (const [name, value] of fields) {
    const label = document.createElement("dt");
    label.textContent = name;
    const description = document.createElement("dd");
    description.textContent = value;
    details.append(label, description);
  }
  panel.append(details);

  const disclosure = document.createElement("details");
  disclosure.innerHTML = `<summary>Delete account</summary>
    <p>This permanently deletes your sign-in. Existing transaction and document records are retained.</p>
    <form>
      <div class="field" id="account-successor-field" hidden>
        <label for="account-successor">New company owner</label>
        <select id="account-successor" name="successor"></select>
      </div>
      <div class="field">
        <label for="delete-confirmation">Type DELETE to confirm</label>
        <input id="delete-confirmation" name="confirmation" type="text" pattern="DELETE" autocomplete="off" required>
      </div>
      <button type="submit">Permanently delete account</button>
    </form>`;
  panel.append(disclosure);
  const form = disclosure.querySelector("form");
  handle(form, async (data) => {
    await request("/workspace/account", {
      confirmation: data.get("confirmation"),
      successor_id: data.get("successor") || null,
    }, "DELETE");
    location.replace("/login");
  });

  if (role === "Owner") {
    const peers = await api("contacts");
    const members = peers.filter((peer) => peer.role !== "Owner");
    if (!members.length) return;
    const admins = members.filter((peer) => peer.role === "Admin");
    if (!admins.length) {
      const info = document.createElement("p");
      info.textContent = "Your company has members. Promote an Employee to Admin before deleting your account.";
      form.replaceWith(info);
      return;
    }
    const select = form.elements.successor;
    select.add(new Option("Select an Admin", ""));
    for (const admin of admins) select.add(new Option(admin.email, admin.id));
    select.required = true;
    form.querySelector("#account-successor-field").hidden = false;
  }
}

function createCompany(panel) {
  panel.insertAdjacentHTML("beforeend", '<form><div class="field"><label for="company-name">Company name</label><input id="company-name" name="name" type="text" required></div><button type="submit">Create company</button></form>');
  handle(panel.querySelector("form"), async (data) => {
    await api("company", { company_name: data.get("name") });
    location.replace("/dashboard");
  });
}

async function members(panel, role) {
  const employee = role === "Employee";
  const choices = [...(employee ? [] : ["Employee"]), "Customer", "Vendor", ...(role === "Owner" ? ["Admin"] : [])];
  panel.insertAdjacentHTML("beforeend", `<form><div class="grid">
    <div class="field"><label for="member-email">Account email</label><input id="member-email" name="email" type="email" required></div>
    <div class="field"><label for="member-role">Role</label><select id="member-role" name="role">${choices.map((choice) => `<option>${choice}</option>`).join("")}</select></div>
    </div><div class="dashboard-uploads"><button type="submit" name="action" value="add">Add member</button>
    <button type="submit" name="action" value="remove">Remove member</button>
    ${role === "Owner" ? '<button type="submit" name="action" value="change_role">Change role</button>' : ""}
    </div></form>`);
  handle(panel.querySelector("form"), async (data) => {
    await api(employee ? "employee-contact" : "member", {
      action: data.get("action"), member_email: data.get("email"), assigned_role: data.get("role"),
    });
    refreshSection();
  });
  const list = document.createElement("ul");
  const contacts = await api("contacts");
  const correspondenceButton = element("correspondence-section");
  if (correspondenceButton) setCorrespondenceAvailability(correspondenceButton, contacts);
  for (const member of contacts) {
    const item = document.createElement("li");
    item.textContent = `${member.email} · ${member.role}`;
    list.append(item);
  }
  panel.append(list);
}

function addRecordForm(panel, kinds, peers, counterpartyLabel) {
  const form = document.createElement("form");
  form.innerHTML = `<div class="grid">
    <div class="field"><label for="kind">Type</label><select id="kind" name="kind"></select></div>
    <div class="field"><label for="title">Title</label><input id="title" name="title" type="text" maxlength="200" required></div>
    <div class="field" id="counterparty-field"><label for="peer">Counterparty</label><select id="peer" name="peer"></select></div>
    <div class="field" id="amount-field"><label for="amount">Amount</label><input id="amount" name="amount" type="number" step="0.01"></div>
    <div class="field" id="file-field"><label for="file">File</label><input id="file" name="file" type="file"></div>
    <div class="field full" id="memo-field"><label for="memo">Memo</label><textarea id="memo" name="memo" maxlength="10000"></textarea></div>
    </div><button type="submit">Save</button>`;
  const kind = form.elements.kind;
  for (const value of kinds) kind.add(new Option(labels[value], value));
  const peer = form.elements.peer;
  peer.add(new Option(counterpartyLabel || "Company", ""));
  for (const contact of peers || []) {
    if (isCounterparty(contact)) peer.add(new Option(contact.email, contact.id));
  }
  form.querySelector("#counterparty-field").hidden = !peers;
  function showFields() {
    const canLogReceipt = kind.value === "receipt" && Boolean(profile.company_id);
    for (const [field, visible] of [["amount", kind.value === "transaction" || canLogReceipt], ["memo", kind.value === "memo"],
      ["file", !["transaction", "memo"].includes(kind.value)]]) {
      form.querySelector(`#${field}-field`).hidden = !visible;
      form.elements[field].required = visible && !(field === "amount" && canLogReceipt);
      form.elements[field].disabled = !visible;
    }
    form.querySelector('label[for="amount"]').textContent = canLogReceipt ? "Transaction amount (optional)" : "Amount";
    form.querySelector("button").textContent = form.elements.file.disabled ? "Save" : "Upload";
  }
  kind.addEventListener("change", showFields);
  showFields();
  panel.append(form);
  handle(form, async (data) => {
    const file = data.get("file");
    const body = {
      action: "add", record_kind: data.get("kind"), record_title: data.get("title"),
      counterparty: data.get("peer") || null, transaction_amount: data.get("amount") || null,
      memo_text: data.get("memo"),
    };
    if (file) {
      if (file.size > 5 * 1024 * 1024) throw new Error("Choose a file of 5 MB or less.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let index = 0; index < bytes.length; index += 8192) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
      }
      body.upload_name = file.name;
      body.upload_base64 = btoa(binary);
    }
    await api("record", body);
    refreshSection();
  });
  return form;
}

function appendStatementTable(item, record) {
  if (!record.statement_rows?.length) {
    if (["bank_statement", "chart_of_accounts", "receipt"].includes(record.kind)) {
      const message = document.createElement("p");
      message.textContent = "No transaction rows could be read from this file.";
      item.append(message);
    }
    return;
  }
  const wrapper = document.createElement("div");
  wrapper.className = "dashboard-table";
  const table = document.createElement("table");
  table.setAttribute("aria-label", `Transactions from ${record.title}`);
  const header = table.createTHead().insertRow();
  for (const label of ["Date", record.kind === "receipt" ? "Merchant" : "Type", "Amount"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const { date, type, amount } of record.statement_rows) {
    const row = body.insertRow();
    for (const value of [date ?? "", type, amount]) row.insertCell().textContent = value;
  }
  wrapper.append(table);
  item.append(wrapper);
}

async function showRecords(panel, kinds, role, operation = "records") {
  const list = document.createElement("ul");
  const accounting = operation === "account-records";
  const transactionLog = accounting && kinds.includes("transaction") ? document.createElement("ul") : null;
  const receipts = [];
  for (const record of await api(operation)) {
    if (!kinds.includes(record.kind)) continue;
    const item = document.createElement("li");
    item.textContent = [record.title, labels[record.kind], record.amount, record.memo].filter((value) => value != null).join(" · ");
    const inTransactionLog = transactionLog && record.kind === "transaction";
    if (inTransactionLog && record.created_at) {
      const time = document.createElement("time");
      time.dateTime = record.created_at;
      time.textContent = new Date(record.created_at).toLocaleDateString();
      item.prepend(time, " - ");
    }
    if (record.filename && record.content_base64) {
      const save = document.createElement("button");
      save.textContent = "Download " + record.filename;
      save.addEventListener("click", () => {
        const bytes = Uint8Array.from(atob(record.content_base64), (character) => character.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
        const link = document.createElement("a");
        link.download = record.filename;
        link.href = url;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      item.append(" ", save);
    }
    if (record.kind === "transaction" && (record.can_edit || ["Owner", "Admin"].includes(role))) {
      const edit = document.createElement("button");
      edit.textContent = "Edit";
      edit.addEventListener("click", async () => {
        const title = prompt("Transaction title", record.title);
        if (title === null) return;
        const amount = prompt("Transaction amount", record.amount);
        if (amount === null) return;
        try {
          await api("record", { action: "edit", record_id: record.id, record_title: title, transaction_amount: amount });
          refreshSection();
        } catch (error) { report(error); }
      });
      item.append(" ", edit);
    }
    if (accounting && !inTransactionLog) {
      if (record.kind === "receipt" && record.content_base64) {
        const progress = document.createElement("p");
        progress.textContent = "Reading receipt...";
        item.append(progress);
        receipts.push({ item, record, progress });
      } else {
        appendStatementTable(item, record);
      }
    }
    (inTransactionLog ? transactionLog : list).append(item);
  }
  if (transactionLog) {
    const heading = document.createElement("h2");
    heading.textContent = "Transaction log";
    panel.append(heading);
    if (transactionLog.childElementCount) {
      panel.append(transactionLog);
    } else {
      const empty = document.createElement("p");
      empty.textContent = "No transactions recorded yet.";
      panel.append(empty);
    }
  }
  panel.append(list);
  for (const { item, record, progress } of receipts) {
    if (!panel.isConnected) break;
    try {
      const result = await api(`receipts/${encodeURIComponent(record.id)}/transaction`);
      progress.remove();
      appendStatementTable(item, { ...record, ...result });
    } catch (error) {
      progress.textContent = error.message;
    }
  }
}

async function accounts(panel, role) {
  const kinds = role === "Employee" ? uploadKinds : ["chart_of_accounts", ...uploadKinds];
  const actions = document.createElement("div");
  actions.className = "dashboard-uploads";
  panel.append(actions);
  const formSlot = document.createElement("div");
  panel.append(formSlot);
  const form = addRecordForm(formSlot, kinds);
  form.hidden = true;
  for (const kind of kinds) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Upload " + labels[kind].toLowerCase();
    button.addEventListener("click", () => {
      formSlot.replaceChildren(form);
      form.reset();
      form.elements.kind.value = kind;
      form.elements.kind.dispatchEvent(new Event("change"));
      form.hidden = false;
      form.elements.file.click();
    });
    actions.append(button);
  }
  if (["Owner", "Admin"].includes(role)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Add transaction";
    button.addEventListener("click", async () => {
      const loading = document.createElement("p");
      loading.textContent = "Loading counterparties...";
      formSlot.replaceChildren(loading);
      try {
        const contacts = await api("contacts");
        if (!loading.isConnected) return;
        loading.remove();
        const transactionForm = addRecordForm(formSlot, ["transaction"], contacts);
        transactionForm.elements.title.focus();
      } catch (error) {
        if (!loading.isConnected) return;
        loading.remove();
        report(error);
      }
    });
    actions.append(button);
  }
  const visibleKinds = role ? [...kinds, "transaction"] : kinds;
  await showRecords(panel, visibleKinds, role, "account-records");
}

async function transactions(panel, role) {
  addRecordForm(panel, ["transaction"], await api("contacts"));
  await showRecords(panel, ["transaction"], role);
}

function setCorrespondenceAvailability(button, contacts) {
  button.disabled = !contacts.some(isCounterparty);
  button.title = button.disabled ? "Add a Customer or Vendor to use Files and Memos." : "";
}

async function updateCorrespondenceAvailability(button) {
  const contacts = await api("contacts");
  setCorrespondenceAvailability(button, contacts);
}

async function correspondence(panel, role) {
  const kinds = ["policy", "legal", "memo"];
  const contacts = await api("contacts");
  if (["Admin", "Owner"].includes(role)) {
    if (contacts.some(isCounterparty)) {
      addRecordForm(panel, kinds, contacts, "Select a contact").elements.peer.required = true;
    } else {
      setCorrespondenceAvailability(element("correspondence-section"), contacts);
    }
  } else {
    addRecordForm(panel, kinds, contacts, "Company");
  }
  await showRecords(panel, kinds, role);
}

handle(element("login-form"), async (data) => {
  await request("/auth/login", data);
  element("login-form").reset();
  await start();
});
element("logout").addEventListener("click", async () => {
  try {
    await request("/auth/logout", {});
    location.replace("/login");
  } catch (error) { report(error); }
});
start();
