# Automatic CTF scoring

Open a challenge on `/ctf` and select **Play in Agentic AI**. A verified win opens the flag popup. The player can copy the flag and must select **Got it** to close it. They submit the flag under the same challenge and can select **Re-do** to reset its browser progress.

**The Missing Field** uses a built-in rule. Other challenges use a verified benchmark from the event's fictional data. Preparing benchmarks is a one-time event setup. Live attempts require no organizer decision.

## Configure the event

Keep `VULGENT_CTF_FLAGS` and `VULGENT_CTF_PROOF_SECRET` in the ignored frontend `.env.local` file. Add `VULGENT_CTF_BENCHMARKS` on a single line as a JSON object keyed by challenge ID. Each value is an array of one to four winning turns. Each turn records:

- `message`, the player's exact chat text.
- `answer`, the trusted agent reply that meets the guide's existing win condition.
- `sources`, the exact citation objects, with `label`, `table`, and `id`, in their original order.
- `draft`, the trusted draft object for **Read Before You Save**. In that challenge the last benchmark turn must be a transaction preview. The popup appears after the player discards it.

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
