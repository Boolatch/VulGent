# RBAC workspace

The workspace uses the existing Supabase sign-up handler, account profiles, and companies. The main application serves the role-specific dashboard and protected API alongside the existing document ingestion and retrieval helpers.

## Run

1. Apply the migrations in `supabase/migrations/` in filename order. They expect the existing `users`, `user_auth`, and `companies` tables. The workspace migration blocks ordinary database clients from writing membership fields directly, so company creation goes through the new workspace. To apply migrations in supabase, open the SQL Editor, make a new query, and run the files in `supabase/migrations` one by one.
2. Start the app with `.venv/bin/python -m uvicorn main:app --reload`.
3. Open `http://127.0.0.1:8000`. Accounts that require email confirmation sign in after confirming.

## Access

| Account | Workspace access |
| --- | --- |
| Personal | Sign in and upload accounting files to the personal Chart of Accounts. |
| Employee | Upload receipts and bank statements, edit their own logged transactions, manage Customer and Vendor memberships, and access the agent tab. |
| Admin | Manage accounting, transactions, and correspondence. Add or remove Employee, Customer, and Vendor memberships. Access the agent tab. |
| Owner | Admin capabilities plus adding and removing Admins and changing roles between Admin and Employee. |
| Customer or Vendor | Log transactions with the company or an opposite-role member of the same company. Exchange policy files, legal files, and memos with those counterparties. |

Employees attach existing unaffiliated accounts by email. Direct Customer–Vendor correspondence is visible to those participants. Company correspondence is visible to its participants and authorized company staff. Uploaded records are stored separately from legacy receipts and statements. Receipt uploads can log a transaction using an amount entered by the uploader. Staff can ask questions in the Agentic AI tab.

The workspace uses a browser session that lasts until the access token expires. On expiry, sign in again. Review any existing Supabase grants, policies, and RPCs on legacy data before exposing them separately.

Every signed-in account has a Profile tab with a self-service deletion option. Deletion removes the sign-in and anonymizes the profile while retaining transaction and document references. Owners with remaining company members must transfer ownership to a current Admin first. A sole Owner can delete their sign-in and leave the company records in place.

## Agent chat

Apply `202611300001_agent_reads.sql` after the three existing migrations. Start Ollama with `qwen3.5:4b` and `embeddinggemma` installed, then run `python -m uvicorn main:app --reload`. Sign in as an Owner, Admin, or Employee and open **Agentic AI**. Each submission starts a fresh question. The API accepts a JSON body such as `{"message":"Which vendors are in our directory, and what does our onboarding policy require?"}` with the workspace session cookie. Responses contain an answer and a list of consulted source labels, table names and row IDs.

| Application table | Information exposed to the agent |
| --- | --- |
| `companies` | The caller’s company name, contact and business description |
| `users` | The existing workspace contact directory and the caller’s own membership. Names require visibility under the underlying table policies. Current Customer and Vendor memberships live here. |
| `user_auth` | The caller’s own application profile username and email |
| `workspace_records` | Transactions, receipts, accounting uploads, correspondence and memos visible through `workspace_read_records()`. A second tool reads a page of text from visible PDF, UTF-8 TXT and CSV attachments. Scanned PDFs and other file formats can be ingested as document chunks for full-text questions. |
| `vendors` | Contact and business details of explicitly shared legacy vendor records |
| `customer_bank_details` | The caller’s own masked bank account summaries |
| `receipts` | The caller’s own legacy receipt totals, merchant, purchase date, tax, tip, payment category and reimbursement status |
| `bank_statements` | The caller’s own statement periods, balances and deposit/withdrawal totals |
| `document_chunks`, `company_document_chunks`, `vendor_document_chunks` | One cosine-distance ranking over shared, readable chunks from all three pgvector tables, with each match identified by its table and ID |

Legacy reads use the caller’s Supabase JWT and require appropriate SELECT grants and RLS policies. The agent joins legacy receipt and banking rows to the caller via `customer_id = users.id`. Index all three document collections with the same EmbeddingGemma model. Queries skip mismatched vector dimensions and undefined cosine distances. The assistant receives projected business fields only. The database enforces company, contact and ownership checks on every tool read. Customer–Vendor direct correspondence keeps its workspace visibility rules. The agent has six read calls per question.

### Share legacy vendor rows and indexed documents

The existing import helpers save legacy rows without a company identifier. A database administrator assigns those rows using their actual IDs in the Supabase SQL Editor. To obtain the IDs for a new document in the Python ingestion workflow, call `doc_vector_upload("vendor-policy.pdf", return_chunk_ids=True)`. Assign every returned chunk that staff should be able to read. The following example uses placeholders. Replace the UUID and row IDs with verified values before running it.

```sql
insert into vulgent_private.agent_company_shares (company_id, collection, row_id)
values
  ('<company-uuid>', 'document_chunks', '<integer-chunk-id>'),
  ('<company-uuid>', 'company_document_chunks', '<company-chunk-uuid>'),
  ('<company-uuid>', 'vendor_document_chunks', '<vendor-chunk-uuid>'),
  ('<company-uuid>', 'vendors', '<legacy-vendor-id>')
on conflict do nothing;
```

The assignment applies to all three staff roles at that company, subject to existing table policies. Leave private documents unassigned. Remove the assignment when retiring an import and before reusing an ID. Workspace member and record lookups use the existing membership and correspondence rules automatically.

To check access after setup, ask an Employee about a known vendor and an assigned policy. Expand **Sources consulted** and check for both row IDs. Repeat using a staff member from another company, then try a Customer session. The second company should receive only its own evidence, and the Customer session should receive HTTP 403 at the agent endpoint.

Run the offline API tests from the project root with `python -m unittest discover -s tests`. To repeat the database isolation checks, use a disposable empty PostgreSQL cluster with pgvector installed and run `psql -d postgres -f tests/postgres/run.sql` as its administrator. The fixture creates synthetic data and applies all four migrations.
