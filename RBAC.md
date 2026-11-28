# RBAC workspace

The workspace uses the existing Supabase sign-up handler, account profiles, and companies. The main application serves the role-specific dashboard and protected API alongside the existing document ingestion and retrieval helpers.

## Run

1. Apply the migrations in `supabase/migrations/` in filename order. They expect the existing `users`, `user_auth`, and `companies` tables. The workspace migration blocks ordinary database clients from writing membership fields directly, so company creation goes through the new workspace.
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

Employees attach existing unaffiliated accounts by email. Direct Customer–Vendor correspondence is visible to those participants. Company correspondence is visible to its participants and authorized company staff. Uploaded records are stored separately from legacy receipts and statements. Receipt uploads can log a transaction using an amount entered by the uploader. The Agentic AI panel remains blank because the existing chat endpoint is a placeholder.

The workspace uses a browser session that lasts until the access token expires. On expiry, sign in again. Review any existing Supabase grants, policies, and RPCs on legacy data before exposing them separately.

Every signed-in account has a Profile tab with a self-service deletion option. Deletion removes the sign-in and anonymizes the profile while retaining transaction and document references. Owners with remaining company members must transfer ownership to a current Admin first. A sole Owner can delete their sign-in and leave the company records in place.
