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

    def test_workspace_base64_wrapping_and_pages(self):
        txt = "hello\n" * 500
        row = {"filename": "memo.txt", "content_base64": base64.encodebytes(txt.encode()).decode()}
        self.assertEqual(attachment_page(row, 1)["next_page"], 2)
        self.assertEqual(attachment_page(row, 2)["text"], txt[2400:])


if __name__ == "__main__":
    unittest.main()
