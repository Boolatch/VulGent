"""Offline tests: real FastAPI routes and Ollama client, synthetic upstream responses."""
import base64
import json
import os
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

import httpx
import ollama
from fastapi.testclient import TestClient

# Import-time settings for test environments without a .env.
os.environ.setdefault("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid")
os.environ.setdefault("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_offline")
import main
from workspace_agent import attachment_page


def call(name, **arguments):
    return {"function": {"name": name, "arguments": arguments}}


class AgentTests(unittest.TestCase):
    def setUp(self):
        self.http = TestClient(main.app)
        self.db = MagicMock()
        self.role = "Employee"
        self.questions = []
        self.executions = []
        self.assistant_turns = []
        self.http.cookies.set(main.SESSION_COOKIE, "test-session")
        self.db.auth.get_user.return_value = SimpleNamespace(user=SimpleNamespace(id="actor"))
        self.db.rpc.side_effect = self.query
        patch.object(main, "get_auth_client", return_value=self.db).start()
        self.model = ollama.Client(host="http://ollama.invalid", transport=httpx.MockTransport(self.ollama_response))
        patch.object(main, "agent_llm", self.model).start()
        self.addCleanup(patch.stopall)

    def query(self, name, args):
        self.executions.append((name, args))
        rows = {
            "workspace_write_record": "memo-id",
            "workspace_employee_contact": None,
            "workspace_profile": [{"company_id": "A", "role": self.role}],
            "workspace_agent_lookup": [{"source_id": "vendor-1", "fields": {"name": "Acme"}}],
            "workspace_agent_chunks": [{"collection_name": "company_document_chunks", "distance": 0.1, "id": "7", "content": "Review the contract.", "embedding": "[1,0]", "document_type": "policy"}],
        }[name]
        query = MagicMock()
        query.order.return_value = query
        query.range.return_value = query
        query.execute.return_value = SimpleNamespace(data=rows)
        return query

    def ollama_response(self, req):
        if req.url.path == "/api/embed":
            return httpx.Response(200, json={"embeddings": [[1, 0]]})
        self.assertEqual(req.url.path, "/api/chat")
        self.questions.append(json.loads(req.content))
        return httpx.Response(200, json={"model": "qwen3.5:4b", "done": True,
                              "message": {"role": "assistant", **self.assistant_turns.pop(0)}})

    def ask(self):
        return self.http.post("/agent/chat", json={"message": "Who is our vendor and what is our policy?"})

    def test_mixed_question_uses_scoped_rows_and_chunks(self):
        self.assistant_turns = [
            {"tool_calls": [call("lookup_records", dataset="vendors", search_text="Acme")]},
            {"tool_calls": [call("search_documents", query="onboarding")]},
            {"content": "Acme [S1]. Review the contract [S2]."},
        ]
        response = self.ask()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([(s["table"], s["id"]) for s in response.json()["sources"]],
                         [("vendors", "vendor-1"), ("company_document_chunks", "7")])
        self.db.postgrest.auth.assert_called_once_with("test-session")
        self.assertEqual([name for name, _ in self.executions],
                         ["workspace_profile", "workspace_agent_lookup", "workspace_agent_chunks"])
        results = [m["content"] for m in self.questions[-1]["messages"] if m["role"] == "tool"]
        self.assertIn("Review the contract", results[-1])
        self.assertNotIn("embedding", results[-1])

    def test_external_role_blocked_before_model(self):
        for self.role in ["Vendor", "Customer", None]:
            self.assertEqual(self.ask().status_code, 403)
        self.assertFalse(self.questions)

    def test_company_overview_seeds_profile_and_policy_evidence(self):
        def lookup(name, args):
            if name != "workspace_agent_lookup":
                return self.query(name, args)
            self.executions.append((name, args))
            rows = {
                "companies": [{"source_id": "company", "fields": {"name": "DemoCorp"}}],
                "workspace_records": [{"source_id": "policy", "fields": {"title": "Vendor Onboarding Policy"}}],
            }
            return SimpleNamespace(execute=lambda: SimpleNamespace(data=rows[args["dataset"]]))

        self.db.rpc.side_effect = lookup
        self.assistant_turns = [{"content": "The company is DemoCorp [S1]. Its files cover vendor onboarding [S2]."}]
        response = self.http.post("/agent/chat", json={"message": "what is the company about gng"})

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([source["id"] for source in response.json()["sources"]], ["company", "policy"])
        searches = [(args["dataset"], args["search_text"]) for name, args in self.executions
                    if name == "workspace_agent_lookup"]
        self.assertEqual(searches, [("companies", ""), ("workspace_records", "policy")])

    def test_session_and_origin(self):
        self.assertEqual(self.http.post("/agent/chat", json={"message": "hi"},
                                       headers={"Origin": "https://different.invalid"}).status_code, 403)
        self.http.cookies.clear()
        self.assertEqual(self.ask().status_code, 401)
        self.assertFalse(self.executions)

    def test_model_cannot_request_arbitrary_tables_or_operations(self):
        self.assistant_turns = [
            {"tool_calls": [call("lookup_records", dataset="auth.users"),
                            call("workspace_write_record", action="add"),
                            call("lookup_records", dataset="vendors", company_id="another-company")]},
            {"content": "Invented answer."},
        ]
        response = self.ask()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["sources"], [])
        self.assertNotIn("Invented", response.json()["answer"])
        self.assertEqual([name for name, _ in self.executions], ["workspace_profile"])

    def test_question_required_and_bounded(self):
        for msg in ("  ", "a" * 2001):
            self.assertEqual(self.http.post("/agent/chat", json={"message": msg}).status_code, 422)

    def test_repeated_requests_stop(self):
        self.assistant_turns = [{"tool_calls": [call("lookup_records", dataset="companies")]}] * 7
        self.assertEqual(self.ask().status_code, 422)
        self.assertEqual(len(self.executions), 7)  # staff check plus six reads

    def test_follow_up_marks_cached_answers_as_reference_only(self):
        self.assistant_turns = [
            {"tool_calls": [call("lookup_records", dataset="users", search_text="Acme")]},
            {"content": "The lookup does not expose other users' phone numbers [S1]."},
        ]
        response = self.http.post("/agent/chat", json={
            "message": "What about their phone number?",
            "history": [{"question": "What is their birth date?", "answer": "Old answer [S99]."}],
        })
        self.assertEqual(response.status_code, 200, response.text)
        messages = self.questions[0]["messages"]
        self.assertEqual(messages[-1]["content"], "What about their phone number?")
        self.assertIn("may contain mistakes", messages[-2]["content"])
        self.assertNotIn("[S99]", messages[-2]["content"])
        self.assertIn("phone number only", messages[0]["content"])
        self.assertIn("lookup exposes", messages[0]["content"])

    def test_retry_cannot_claim_hidden_fields_are_missing_from_database(self):
        self.assistant_turns = [
            {"tool_calls": [call("lookup_records", dataset="users", search_text="Acme")]},
            {"content": "The database record has no birth date or phone number [S1]."},
        ]
        response = self.http.post("/agent/chat", json={
            "message": "try again",
            "history": [
                {"question": "What is their birth date and phone number?", "answer": "The database has neither."},
                {"question": "Are you sure?", "answer": "Yes."},
            ],
        })
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["answer"],
                         "The users lookup does not expose birth dates. "
                         "The users lookup only exposes your own phone number. [S1]")

    def test_invalid_citations_are_retried_with_current_labels(self):
        self.assistant_turns = [
            {"tool_calls": [call("lookup_records", dataset="vendors")]},
            {"content": "Old answer [S9]."},
            {"content": "Acme [S1]."},
        ]
        response = self.ask()
        self.assertEqual(response.json()["answer"], "Acme [S1].")
        self.assertFalse(self.questions[-1].get("tools"))
        self.assertIn("S1", self.questions[-1]["messages"][-1]["content"])

    def test_answer_without_valid_citations_is_not_displayed(self):
        self.assistant_turns = [
            {"tool_calls": [call("lookup_records", dataset="vendors")]},
            {"content": "Unverified claim."},
            {"content": "Unverified claim [S2]."},
        ]
        response = self.ask()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("Unverified claim", response.json()["answer"])
        self.assertEqual(response.json()["sources"][0]["label"], "S1")

    def test_purchase_chat_drafts_then_confirmation_writes_transaction(self):
        self.role = "Owner"
        self.assistant_turns = [
            {"tool_calls": [call("draft_transaction", title="Taco Bell purchase", amount="40.00")]},
        ]
        response = self.http.post("/agent/chat", json={
            "message": "ok record a new transaction for me: I bought taco bell for 40 bucks",
        })
        self.assertEqual(response.status_code, 200, response.text)
        draft = response.json()["draft"]
        self.assertEqual(draft["kind"], "draft_transaction")
        self.assertEqual(draft["data"]["amount"], "40.00")
        self.assertEqual([name for name, _ in self.executions], ["workspace_profile"])
        self.assertEqual(self.http.post("/agent/create-transaction", json=draft["data"]).status_code, 200)
        self.assertEqual(self.executions[-1], ("workspace_write_record", {
            "action": "add", "record_kind": "transaction", "record_title": "Taco Bell purchase",
            "transaction_amount": "40.00", "counterparty": None,
        }))
        self.role = "Employee"
        self.assertEqual(self.http.post("/agent/create-transaction", json=draft["data"]).status_code, 403)

    def test_employee_chat_drafts_contact_only(self):
        self.assistant_turns = [
            {"tool_calls": [call("draft_contact", email="new@example.test", role="Vendor")]},
        ]
        response = self.http.post("/agent/chat", json={"message": "Add new@example.test as a vendor"})
        self.assertEqual(response.json()["draft"]["kind"], "draft_contact")
        names = [tool["function"]["name"] for tool in self.questions[0]["tools"]]
        self.assertIn("draft_contact", names)
        self.assertNotIn("draft_transaction", names)
        self.assertNotIn("draft_memo", names)
        self.assertEqual([name for name, _ in self.executions], ["workspace_profile"])

    def test_memo_draft_does_not_write_and_confirmation_uses_existing_rpc(self):
        self.role = "Admin"
        self.assistant_turns = [{"content": '{"title":"Vendor review","memo":"Please review the agreement."}'}]
        draft = self.http.post("/agent/memo-draft", json={"message": "Ask the vendor to review the agreement."})
        self.assertEqual(draft.status_code, 200, draft.text)
        self.assertEqual([name for name, _ in self.executions], ["workspace_profile"])
        memo = {**draft.json(), "counterparty": "11111111-1111-4111-8111-111111111111"}
        response = self.http.post("/agent/create-memo", json=memo)
        self.assertEqual(response.json(), {"id": "memo-id"})
        self.assertEqual(self.executions[-1], ("workspace_write_record", {
            "action": "add", "record_kind": "memo", "record_title": memo["title"],
            "memo_text": memo["memo"], "counterparty": memo["counterparty"],
        }))
        self.role = "Employee"
        self.assertEqual(self.http.post("/agent/create-memo", json=memo).status_code, 403)
        self.assertEqual(self.executions[-1][0], "workspace_profile")

    def test_employee_can_only_add_customer_or_vendor(self):
        for role in ("Owner", "Admin", "Employee"):
            denied = self.http.post("/agent/add-contact", json={"email": "test@example.test", "role": role})
            self.assertEqual(denied.status_code, 422)
        self.assertEqual(self.executions, [])
        for role in ("Customer", "Vendor"):
            response = self.http.post("/agent/add-contact", json={"email": "test@example.test", "role": role})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(self.executions[-1], ("workspace_employee_contact", {
                "action": "add", "member_email": "test@example.test", "assigned_role": role,
            }))
        self.role = "Vendor"
        self.assertEqual(self.http.post("/agent/add-contact", json={
            "email": "test@example.test", "role": "Customer",
        }).status_code, 403)
        self.assertEqual(self.executions[-1][0], "workspace_profile")

    def test_workspace_base64_wrapping_and_pages(self):
        txt = "hello\n" * 500
        row = {"filename": "memo.txt", "content_base64": base64.encodebytes(txt.encode()).decode()}
        self.assertEqual(attachment_page(row, 1)["next_page"], 2)
        self.assertEqual(attachment_page(row, 2)["text"], txt[2400:])


if __name__ == "__main__":
    unittest.main()
