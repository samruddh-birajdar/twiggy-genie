# Twiggy Genie · 20-minute walkthrough

Use a fresh guest session and the [live app](https://twiggy-genie-snowy.vercel.app/). Keep credentials and bearer tokens off screen.

| Minutes | Demonstrate | Code to explain |
| --- | --- | --- |
| 0–3 | Add D0101, change the quantity to two, decline the preview. Point out the ₹316 total and the unchanged cart after declining. | [Browser chat and tool trace](public/account.js) |
| 3–6 | Compare a web session with an external assistant. Trace a request through the shared tool factory. | [HTTP routes and schemas](server.ts), [in-process client](genie.ts) |
| 6–9 | Explain how a menu item qualifies. Show where price, travel time, city, open status and allergens are checked. | [Catalogue and commerce](commerce.ts), [conversation limits](constraints.ts) |
| 9–13 | Lower the budget to ₹300 including delivery. Explain why two portions can no longer be checked out. Reset filters, preview again and approve the simulated order. | [Cart validation and approval](commerce.ts), [row lock and persistence](database.ts) |
| 13–16 | Walk through a failed tool stream and an injected restaurant description. Show how the tests inspect state after failure. | [Provider recovery](recovery.test.mjs), [MCP stress tests](stress.test.mjs) |
| 16–20 | Explain the scoring method, one failed task, limitations and what you would improve. | [Runner](scripts/official.mjs), [per-case results](official-results.json) |

## Questions to rehearse

**Why validate again after search?** A client can send a dish ID directly. Eligibility and the delivery-inclusive total are checked against the candidate cart before committing an edit, then checked again at checkout.

**What if two requests reuse an approval?** The database locks the user row for the transaction. The first successful placement consumes the approval. The next request reads the updated state. A confirmation ID alone cannot prove that an external assistant actually asked the person.

**Why is case 5 unfulfilled?** The supplied budget is ₹400. The request expects a second approval above ₹2,000. Raising the budget automatically would violate the profile. A separate high-budget test exercises the second approval.

**What does 85% measure?** The local runner uses all 40 supplied prompts, the chat handler and MCP tools with scripted follow-ups. It disables Groq. The result covers deterministic paths and does not predict hidden-test performance or free-form conversation quality.
