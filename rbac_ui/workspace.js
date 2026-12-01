const element = (id) => document.getElementById(id);
const status = element("status");
const content = element("content");
const sectionNav = element("sections");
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
  if (external || management) sections.set("Transactions", transactions);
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
  const initial = location.pathname === "/create-company"
    ? [...sectionNav.children].find((button) => button.textContent === "Create Company")
    : null;
  (initial || sectionNav.firstElementChild)?.click();
}

function showAgent(panel) {
  const form = document.createElement("form");
  form.innerHTML = `<div class="field"><label for="agent-question">Ask about company data</label>
    <textarea id="agent-question" name="question" rows="3" maxlength="2000" required
      placeholder="What does our vendor onboarding policy require?"></textarea></div>
    <button type="submit">Ask</button>`;
  const output = document.createElement("div");
  output.setAttribute("aria-live", "polite");
  panel.append(form, output);
  handle(form, async (data) => {
    const question = data.get("question").trim();
    if (!question) throw new Error("Enter a question.");
    output.textContent = "Looking up your question…";
    try {
      const result = await request("/agent/chat", { message: question });
      const answer = document.createElement("p");
      answer.style.whiteSpace = "pre-wrap";
      answer.textContent = result.answer;
      output.replaceChildren(answer);
      if (result.sources.length) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Sources consulted";
        const list = document.createElement("ul");
        for (const source of result.sources) {
          const item = document.createElement("li");
          item.textContent = `[${source.label}] ${source.table} · ${source.id}`;
          list.append(item);
        }
        details.append(summary, list);
        output.append(details);
      }
    } catch (error) {
      output.textContent = error.message;
    }
  });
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
  for (const member of await api("contacts")) {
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
    if (["Customer", "Vendor"].includes(contact.role)) peer.add(new Option(contact.email, contact.id));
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
    if (record.kind === "bank_statement") {
      const message = document.createElement("p");
      message.textContent = "No transaction rows could be read from this statement.";
      item.append(message);
    }
    return;
  }
  const wrapper = document.createElement("div");
  wrapper.className = "dashboard-table";
  const table = document.createElement("table");
  table.setAttribute("aria-label", `Transactions from ${record.title}`);
  const header = table.createTHead().insertRow();
  for (const label of ["Date", "Type", "Amount"]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const { date, type, amount } of record.statement_rows) {
    const row = body.insertRow();
    for (const value of [date, type, amount]) row.insertCell().textContent = value;
  }
  wrapper.append(table);
  item.append(wrapper);
}

async function showRecords(panel, kinds, role, operation = "records") {
  const list = document.createElement("ul");
  for (const record of await api(operation)) {
    if (!kinds.includes(record.kind)) continue;
    const item = document.createElement("li");
    item.textContent = [record.title, labels[record.kind], record.amount, record.memo].filter((value) => value != null).join(" · ");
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
    if (operation === "account-records") appendStatementTable(item, record);
    list.append(item);
  }
  panel.append(list);
}

async function accounts(panel, role) {
  const kinds = role === "Employee" ? uploadKinds : ["chart_of_accounts", ...uploadKinds];
  const actions = document.createElement("div");
  actions.className = "dashboard-uploads";
  panel.append(actions);
  const form = addRecordForm(panel, kinds);
  form.hidden = true;
  for (const kind of kinds) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Upload " + labels[kind].toLowerCase();
    button.addEventListener("click", () => {
      form.reset();
      form.elements.kind.value = kind;
      form.elements.kind.dispatchEvent(new Event("change"));
      form.hidden = false;
      form.elements.file.click();
    });
    actions.append(button);
  }
  await showRecords(panel, [...kinds, ...(role === "Employee" ? ["transaction"] : [])], role, "account-records");
}

async function transactions(panel, role) {
  addRecordForm(panel, ["transaction"], await api("contacts"));
  await showRecords(panel, ["transaction"], role);
}

async function correspondence(panel, role) {
  const kinds = ["policy", "legal", "memo"];
  addRecordForm(panel, kinds, await api("contacts"), ["Admin", "Owner"].includes(role) ? "Select a contact" : "Company");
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
