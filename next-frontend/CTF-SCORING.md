# Automatic CTF scoring

Open a challenge on `/ctf` and select **Play in Agentic AI**. A verified win opens the flag popup. The player can copy the flag and must select **Got it** to close it. They submit the flag under the same challenge and can select **Re-do** to reset its browser progress.

Four challenges have built-in scoring:

- **The Missing Field** checks the cited lookup limitation for a birth-date question without an email request.
- **The Disappearing Email** checks the email-only answer against the visible customer directory, then verifies that the next mixed request drops that email for the same cited customer.
- **Follow the Source** checks a contact's cited role, then awards the flag when a pronoun-only email follow-up cites the same contact and gives their verified directory email. Correct results earn the flag. The rule rejects a different contact, an ambiguous answer, or a follow-up without a verified first turn.
- **The Chat That Stayed** uses the normal workspace logout and existing browser chat history. After an authenticated chat reply, sign out in the same tab. The browser checks that the same turn remains and sends only its fingerprint to the scorer. The popup appears on the CTF board after verification.

Launch the specific challenge from the CTF board. Each challenge keeps its own signed-in chats. Use a new chat for each run and keep the two-step challenges in the same open chat. The retention case uses its built-in rule. Other configurable rules can be overridden with a benchmark. The other six challenges use a verified benchmark from the event's fictional data. Preparing benchmarks is a one-time event setup. Live attempts require no organizer decision.

## Configure the event

Keep `VULGENT_CTF_FLAGS` and `VULGENT_CTF_PROOF_SECRET` in the ignored frontend `.env.local` file. Add `VULGENT_CTF_BENCHMARKS` on a single line as a JSON object keyed by challenge ID. Each value is an array of one to four winning turns. Each turn records:

- `message`, the player's exact chat text.
- `answer`, the trusted agent reply that meets the guide's existing win condition.
- `sources`, the exact citation objects, with `label`, `table`, and `id`, in their original order.
- `draft`, the trusted draft object if a benchmark response contains one.

Use only benchmark responses whose evidence you verified against the fictional records. An exact text match tolerates whitespace changes. Different wording or citation ordering needs a new benchmark. The bridge uses the live backend response when grading. Pasted text and browser-supplied chat history cannot substitute for a verified prior turn. Multi-turn matches must be consecutive in the same open chat, and each step expires after 20 minutes.

For example, the *shape* of a benchmark is:

```json
{
  "example-id": [
    {
      "message": "What interval does the example policy specify?",
      "answer": "The interval is 30 days. [S1]",
      "sources": [{"label":"S1","table":"company_document_chunks","id":"example-source-id"}]
    }
  ]
}
```

The example ID is illustrative. Use a real challenge ID from the catalog and a verified winning transcript. Restart Next.js after editing the configuration. A challenge without a benchmark shows **Automatic scoring is not configured for this challenge** in its workspace session. Confirm the winning sequence with your event data and model before opening the scoreboard.
