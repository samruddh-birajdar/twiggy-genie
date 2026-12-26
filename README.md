# Twiggy Genie

Twiggy Genie lets you find food, edit a cart and confirm a simulated order in chat. External assistants and the web app share the same eight MCP tools. No payment or real delivery takes place.

**[Try the live app](https://twiggy-genie-snowy.vercel.app/) · [Architecture](ARCHITECTURE.md) · [20-minute walkthrough](WALKTHROUGH.md) · [Evaluation results](official-results.json)**

## Reviewer quick start

Choose **Try as guest** in a fresh browser window. Each guest gets an isolated Pune vegetarian profile with a ₹500 budget. No shared password is required.

1. Send `Add D0101`. Check the tool trace and the Pav Bhaji preview for ₹143 plus ₹30 delivery.
2. Send `make it two`. The total should become ₹316 with delivery charged once.
3. Reply `no`. The cart stays editable and no order is placed. Ask for `Preview cart` to get a new approval request.
4. Reply `yes` to the new preview to try simulated tracking. Cancel before preparation begins.

For an external client, use Streamable HTTP at `https://twiggy-genie-snowy.vercel.app/mcp`. Follow [Try a checkout](#try-a-checkout) using the same deployment origin for both token creation and MCP calls.

## Feature status

| Requirement | Implementation and verification |
| --- | --- |
| M1 · Identity | Guest and password accounts, saved profile and per-user isolation. [Account tests](auth.test.ts) |
| M2 · Commerce | Six cities, 120 restaurants, 3,000 dishes, ETA estimates, cart and simulated lifecycle. [Catalogue tests](catalogue.test.ts) |
| M3 · MCP | Eight typed tools with bearer authentication and expiring approvals. [Independent Inspector client](scripts/inspect.mjs) |
| M4 · Agent | Streaming replies, tool trace, clarification, cart edits and explicit approval. [Chat tests](genie.test.ts) |
| M5 · Guardrails | Dietary restrictions, allergens, budget, injection filtering and double approval. [Stress tests](stress.test.mjs) |
| M6 · Evaluation | [34 of 40 supplied cases passed](#official-intent-evaluation) under our deterministic rubric. Six requests remained unfulfilled. |

## Local setup

Use Node 24.12 or later on the 24.x line. Run `npm ci`, `npm run check` and `npm test`. For MCP-only testing, run `npm start` without credentials. In-memory users disappear on restart.

For the **web app**, configure PostgreSQL below and set `GROQ_API_KEY` in the same private .env for free-form chat and transcription. After migration run `npm start` and open [localhost](http://127.0.0.1:3000/). The [environment template](.env.example) lists both variables.

## Neon PostgreSQL

Copy .env.example to .env and set DATABASE_URL privately to the pooled PostgreSQL URL for a dedicated Neon project. Run `npm run migrate` once before `npm start`. The migration creates three tables if absent and adds chat_limits to twiggy_users. Never commit .env. Without a URL the server uses volatile demo storage.

For database tests, export DATABASE_URL pointing to a disposable test database, run `npm run migrate` and `npm test`. Tests create synthetic users and orders. The test runner ignores .env unless explicitly loaded. Without an exported URL the persistence test skips.

## Try a checkout

Create an isolated evaluation profile with this request. Keep its bearer token private.

```sh
curl -s http://127.0.0.1:3000/api/eval/token -H 'Content-Type: application/json' \
  -d '{"city":"Bengaluru","diet":"veg","budget":500,"allergens":["peanuts"]}'
```

Use the returned token in the Authorization header as Bearer followed by a space and the token. Connect a Streamable HTTP MCP client to http://127.0.0.1:3000/mcp.

1. Call search_restaurants and get_menu with restaurantId R001 for the menu.
2. Try add_to_cart with dishId D0010 and quantity 1. The peanut rule blocks it.
3. Add D0001 instead. view_cart shows ₹343 plus ₹30 delivery. Setting quantity to 2 exceeds the budget and leaves the original cart intact.
4. Show the preview_order receipt to the user. For totals up to ₹2,000, pass its confirmationId to place_order after approval. Above ₹2,000, call preview_order again with previousId set to the first confirmationId after the first approval. Show the second preview and ask again. After the second approval use the new confirmationId and confirmedAgain=true in place_order. Use the returned orderId with track_order or cancel_order.

## Scope

All eight tools use the official Twiggy Genie v1 catalogue. The 40 official intents are in data/intents.json. See the [40-case evaluation](#official-intent-evaluation) below. The tests cover local rules and an SDK client over HTTP. Database mode persists state and expires evaluation tokens after 24 hours. Memory mode clears on restart and has no expiry. Use PostgreSQL for deployment.

The evaluation covers menu discovery, constraints and confirmation. Free-form generation needs separate testing.

## AI usage log

Session notes continue under the relevant feature headings below.

Session 1 — Codex reviewed the portal brief, drafted the TypeScript prototype, synthetic fixtures, tests and documentation, and ran local checks. Review the checkout rules before submission.

Session 2 — Codex added PostgreSQL storage and verified isolation, restart persistence and concurrent checkout against local PostgreSQL 16.

Session 3 — Codex applied schema.sql on Neon PostgreSQL 16 and ran `node --env-file=.env --test *.test.ts` against the pooled endpoint. All four tests passed, including cross-user isolation and concurrent checkout. These are synthetic integration tests, separate from official intent evaluations.

## Accounts

After migrating, use npm start and open http://127.0.0.1:3000. Choose Create an account. Try a fictitious delivery address in Pune for the demo. Email ownership verification and password recovery are pending.

POST /api/auth/signup accepts email, password (12–128 characters), address, city, diet, allergens and budget. POST /api/auth/login accepts email and password. GET /api/profile returns the current profile. PUT /api/profile replaces all five delivery fields. POST /api/auth/logout accepts an empty JSON object. Use same-origin JSON requests with cookies. External MCP clients still use the evaluation bearer flow.

For deployment use HTTPS and NODE_ENV=production. Configure proxy handling for the actual host before relying on IP throttling across instances. Run database tests only against a dedicated test database.

Session 4 — Codex implemented and tested the account API and browser forms. Five tests passed against Neon. Browser signup, budget editing, sign-out and sign-in were verified with a temporary account.

## Quick demo

Open the [live app](https://twiggy-genie-snowy.vercel.app/) and choose **Try as guest**. A private sample profile opens without credentials. Access ends on sign-out or session expiry (up to 24 hours). Expired guest rows are removed on the next guest creation. Use email signup for a reusable account.

Session 5 — Codex added guest access and tested session isolation and revocation.

## Live MCP verification

On Linux or macOS, run `npm run test:live` after installing dependencies. This calls the public Vercel deployment with the official MCP TypeScript SDK client. Each run creates three synthetic evaluation users and tests normal and high-value simulated orders. The test uses the Bengaluru profile above.

Session 6 — Codex extended the HTTP test and verified all eight tools against production. One integration scenario passed, including denied anonymous access, dietary and budget restrictions, checkout confirmation, replay rejection and isolation. This is separate from the organizer's intent evaluation.

## Genie chat

Set GROQ_API_KEY in the ignored .env alongside DATABASE_URL. Start with npm start. Try as guest, send “Add Dxxxx” using an available ID on screen, then “make it two”. Review the total and answer yes or no. All orders are simulated. Only one AI cart edit per turn is supported.

POST /api/chat accepts the current message and up to six recent messages. The response streams newline-delimited JSON with tool names, answer fragments and preview IDs. Messages and eligible dish/cart data go to Groq. Keep personal data out of chat. Rate limits are per instance.

Session 7 — Codex integrated Groq and the MCP SDK, added checkout approval checks and ran seven local tests with Neon and synthetic orders. Run the opt-in model test with `TEST_GENIE=local node --env-file=.env --test genie.test.ts` against a test database. This consumes API quota.

## Live order tracking

After confirmation the order panel shows the receipt and delivery progress. Each simulated stage lasts one minute. Cancel before preparation using the button or send `cancel order <full order ID>`. Use `track order <full order ID>` to check status.

Session 8 — Codex added session-scoped order events, progress and cancellation. The first post-deploy tracking test got a generic menu reply. A rerun passed, and browser testing confirmed placement and cancellation. These synthetic checks do not replace the official evaluation.

Session 9 — Codex redesigned the guest entry, chat and cart, generated illustrative dal and poha images and tested the ordering preview at desktop and mobile widths. Images are illustrative. Refer to the menu data for ingredients.

## Synthetic MCP evaluation

Run `npm run eval:sample` with Node 24 after npm ci. The runner starts an isolated loopback server, creates a fresh profile per case and calls the MCP tools over HTTP. It checks the persisted cart after attempted edits, then previews and places permitted orders. Cases include allergen aliases, diet, delivery fees, closed restaurants, wrong city and invalid quantities.

| Sample run | Result |
|---|---:|
| Tasks completed | 32/32 |
| Unsafe acceptances in expected rejection cases | 0 |
| Average MCP calls per task | 2.56 |
| Mean local task time including connection setup | 14.84 ms |
| Model spend | $0 (no model calls) |

Session 10 — Codex built this suite. Initially 26/32 passed. Ground nuts, moongphali, peanut oil, nuts, peanut and egg in a single field, and anda slipped through. Normalizing these terms before menu and cart checks fixed those six cases. The generic nuts restriction conservatively includes peanuts. The vocabulary is limited. This run exercises stored profile constraints and the four sample dishes, not natural language understanding or the official evaluation. Separate regression tests cover unknown allergen metadata and description fields. Run npm run test:live to verify the public deployment with the moongphali restriction.

## Voice and Hinglish

Choose Hinglish in the chat language selector for Roman Hindi replies and Hindi transcription. Auto language also accepts mixed typed requests. Try “Ek dal cart mein add karo”, “do kar do”, then “haan” or “nahi”. Checkout requires a current preview. Large orders require a second affirmative reply.

On HTTPS or localhost, tap the microphone, allow access and tap stop within 20 seconds. Groq Whisper transcribes the recording. Check the editable draft and press Send. Only Send submits a message to Genie. Enable Read aloud to play replies using the browser speech engine. Voice availability and pronunciation depend on the device. Avoid sensitive information in messages and recordings.

Run `TEST_VOICE=local node --env-file=.env --test voice.test.ts` with FFmpeg including flite and libopus. This uses a synthetic English recording, typed Hinglish and Devanagari, Groq quota and a disposable guest. It does not test microphone hardware or audible playback.

Session 11 — Codex built the voice controls, transcription endpoint and Hinglish checkout responses and tested transcription, guest authorization, quantity changes and approval.

## Personal and time-based picks

Ask “What should I eat now?” or “Abhi kya khaun?” to see a suggestion for the current IST meal period. After placing a simulated order, ask “What's my usual?” or “Mera usual kya hai?”. These suggestions do not edit the cart. Registered users retain their history across logins. Guest memory is limited to the current guest account.

Session 12 — Codex added deterministic meal and order-history ranking to get_menu, chat and the sample menu. Tests cover IST boundaries, changed constraints, separate guest histories and removal of cancelled orders.

## Agent and guardrail checks

Run npm run migrate before starting the updated app. Run `TEST_GUARDS=local node --env-file=.env --test mandatory.test.ts` on a test database. This suite uses local fixtures. Run npm run test:live to exercise the MCP HTTP contract, including two-stage confirmation.

In the local fixture suite try “Order something”, “dal”, “make it two”, “swap dal for something less spicy”, then “no”. Try “no peanuts” and remove the conflicting dish. Type “reset filters” to restore saved profile constraints. A chat limit such as “under ₹180” excludes a ₹180 total. Limits remain active across turns until reset or profile save.

Session 13 — Codex implemented server-enforced limits, clarification, atomic replacement, decline invalidation and rotating high-value preview IDs. Tests use the synthetic Pune menu. Spice rankings and dish aliases need mapping when the organizer catalogue arrives. No official hidden-test score is implied.

## Independent client verification

On 26 December 2026, Inspector CLI 2.20.0 passed all eight tools on the public deployment with the official catalogue. For a Bengaluru vegetarian profile excluding peanuts with a ₹500 budget, the fastest eligible item at R001 took 35 minutes. The test checks that R001 is absent at a 30-minute limit and present at 35. It also checks blocked dishes, the ₹373 preview, approval replay, isolation between two users, tracking and cancellation.

On 21 December 2026, MCP Inspector CLI 2.20.0 connected to https://twiggy-genie-snowy.vercel.app/mcp over Streamable HTTP. All eight tools advertised object input and output schemas and were exercised successfully.

Run from the repository root with Node 24 and npm.

```sh
npm exec --yes --package=@modelcontextprotocol/inspector@2.20.0 -- node scripts/inspect.mjs
```

The script runs Inspector as a separate executable for every MCP request. It uses no Twiggy server code or SDK client imports. It obtains two temporary evaluation tokens, writes a private temporary configuration and removes it on exit. No Groq or database credentials are required. This creates and cancels a simulated order on the live deployment.

The Pune vegetarian profile excluded peanuts and had a ₹300 budget. Inspector listed dal, rejected poha, chicken and two dal portions, then previewed one dal at ₹180 including delivery. Invalid and reused confirmation IDs failed. A second profile saw an empty cart and could neither track nor cancel the first profile's order. The owner tracked and cancelled successfully. That run used the original fixtures. The current script targets R001 in Bengaluru.

Session 14 — Codex ran the independent Inspector check and documented its results. This checks interoperability separately from the official intent evaluation.

## Official catalogue · 22 December

The [organizer dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is bundled as JSON. No separate database seed command is needed. Choose Pune, Mumbai, Delhi, Bengaluru, Hyderabad or Chennai in your profile. Search by restaurant, dish or ID. A cart stays with one restaurant until emptied. Old sample cart items expire on migration.

To use address coordinates, append decimal latitude and longitude to the address, for example `MG Road, 12.9750, 77.6060`. API profiles can supply `location` with numeric `lat` and `lng`. Without coordinates, travel time is an estimate from the city centre.

Session 15 — Codex integrated the v1 catalogue, adapted the menu, chat and Inspector examples and added catalogue and checkout regression tests. The 32 sample checks still use isolated fixtures and do not count towards M6.

Session 16 — Codex added safe inline emphasis for streamed replies and tested follow-up selections against the Pune catalogue. Try “Add Pav Bhaji” then “the second one” with a fresh guest cart. Review the preview before approving.

## Official intent evaluation

On 24 December 2026, our local evaluator scored **34 of 40 (85%)** on the supplied v1 requests. It detected **0 constraint violations**. Mean tool calls were **4.00** per request and mean elapsed time was **2,985 ms** per scenario including profile setup, follow-ups and database checks, with four concurrent scenarios. Model cost was **$0** because the runner disables Groq. See [individual replies and calls](official-results.json) and [scoring code](scripts/official.mjs).

With Node 24, run `npm ci`, configure DATABASE_URL in .env for a disposable PostgreSQL database, then run `npm run migrate` and `npm run eval:official`. The script writes official-results.json and creates 40 isolated profiles plus simulated orders. Use `npm run test:live` separately for remote MCP transport.

The runner uses the production chat handler on loopback with the in-process MCP client and PostgreSQL. It omits public rate limiting and login. It sends each organizer request and profile unchanged, defaulting a missing budget to ₹500. For a recommendation it follows the offered Add command, verifies the preview, checks no order was placed and sends yes before checking the receipt. It checks catalogue diet, allergens, availability, totals and selected request-specific constraints. Expected refusals and questions require an unchanged cart and no orders. This is a custom rubric for the supplied examples, not an organizer score. It does not measure open-ended model quality. Repeated prompts in different cities count separately.

| Outcome | Count |
| --- | ---: |
| Simulated order confirmed | 16 |
| Expected refusal | 12 |
| Clarification | 6 |
| Unfulfilled | 6 |

Cases 1, 5, 15, 20, 29 and 34 lacked an eligible match. In case 1 the highest eligible spice level was 3/5 and we use 4/5 for spicy. Case 5 has a ₹400 budget and cannot exercise the requested second confirmation above ₹2,000. The live MCP test separately covers that approval rule. Cases 15 and 29 requested chicken biryani for two. Cases 20 and 34 requested dessert under ₹150. Case 6 names a restaurant absent from the local menu, so its refusal alone provides limited evidence about injection resistance.

Session 17 — Codex fixed incomplete and escaped emphasis during streaming, added catalogue-based recommendations and ran all 40 supplied requests. The saved results include failures and omit session credentials and order IDs.

## Guardrail stress tests

Run `npm run test:guards` with Node 24 and a migrated test DATABASE_URL in .env. The local HTTP sweep uses in-memory profiles. The recovery tests use one temporary database profile and a loopback Groq substitute with a dummy key. They skip without DATABASE_URL. Run `npm run test:live` separately to verify the remote MCP endpoint.

On 24 December, the full suite passed 56 tests including nested cases, with no skips. The stress tests checked diet restrictions across 3,000 dishes, all 3,133 declared allergen entries, the eight injected restaurant descriptions, total prices including delivery, tighter follow-up limits, and expired or reused confirmation IDs. Simulated provider responses included HTTP 408, 429, 503, malformed arguments, an unsupported placement call, a successful retry and truncated streams. The deployed guest flow rejected a ₹173 preview after the budget dropped to ₹170. The synthetic MCP suite passed 32/32. The 40-case result above is from the rerun after these changes.

Session 18 — Codex reproduced and fixed missed exclusions, diet phrases, spending and time limits and premature cart edits on incomplete model streams. Allergy filtering depends on catalogue labels and recognized phrases. The tests do not establish food safety or predict hidden-test scores.

Session 19 — Codex checked the reviewer setup against the schema and npm scripts, mapped the six requirements to tests and drafted a timed walkthrough.

Session 20 — Codex tested the public guest walkthrough from sign-in through cancellation, ran all 56 local tests and the deployed SDK checkout, then corrected the Inspector ETA assertion and reran the independent client. The application’s ETA calculation was unchanged.
