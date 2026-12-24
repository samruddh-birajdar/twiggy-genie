# Twiggy Genie

```mermaid
flowchart LR
  Browser[Guest or account] -->|Session cookie| Web[Express web API]
  Web -->|Chat| Genie
  Genie -->|Free-form requests| Groq
  Genie -->|In-process MCP client| Tools
  Assistant[External assistant] -->|POST /api/eval/token| Auth[Profile and token]
  Assistant -->|Bearer token| Remote[POST /mcp]
  Remote -->|Streamable HTTP| Tools[Shared MCP tool factory]
  Tools --> Commerce
  Web -->|Menu and cart panel| Commerce
  Commerce --> Catalogue[Read-only v1 JSON]
  Auth --> DB[(PostgreSQL)]
  Commerce -->|Per-user transactions| DB
```

## Data model

The [migration](schema.sql) defines three tables. The catalogue stays in versioned JSON so a new deployment serves the same IDs without an import job.

| Table | Key | Responsibility |
| --- | --- | --- |
| `twiggy_users` | `id` | Unique token digest, expiry, saved profile, conversation limits, cart and pending approval |
| `twiggy_accounts` | `user_id` | Optional one-to-one account, unique email, password hash or guest marker, delivery address |
| `twiggy_orders` | `user_id, id` | Many orders per user, creation time, cancellation flag and receipt snapshot |

Both foreign keys cascade on user deletion. An evaluation profile needs only a user row. A guest gets an account row with a generated address under `guest.invalid` for the email field and a non-login marker.

## Checkout and isolation

Each token selects one profile, cart, outstanding preview and order map. Tools never accept a user ID. A cart maps dish IDs to absolute quantities. Orders keep a receipt and creation timestamp. Status advances one stage per minute when read. Cancellation stops when preparation begins.

An edit validates a candidate cart before replacing the old one. Preview records a five-minute ID and receipt snapshot. Checkout recomputes the receipt, matches the ID and snapshot, and consumes the preview in the same synchronous operation. Above ₹2,000 the server rotates the preview ID on first approval. Only the second ID plus confirmedAgain can authorize placement. External clients must still collect actual user consent.

With DATABASE_URL configured, twiggy_users stores a profile, hashed bearer token, expiry, cart and preview. twiggy_orders stores each receipt keyed by user and order ID. Each tool locks its user row with SELECT FOR UPDATE, loads the state and commits changes before returning. Concurrent checkouts therefore cannot consume the same preview twice. Loading all user orders per call keeps the prototype simple but will need pagination or targeted queries at scale. The memory fallback is for local demos only. A cart allows one restaurant and charges ₹30 once. Prices use whole rupees. Allergen aliases are limited.

## Accounts

twiggy_accounts references twiggy_users one-to-one. Registered users sign in with a normalized email and an Argon2id password hash. Evaluation profiles have no login. Signup inserts both rows atomically. Login rotates the single 24-hour session and clears any pending preview. The browser gets a session-only HttpOnly SameSite Strict cookie, Secure in production. The server stores a digest of the random token. Logout expires it. Profile updates use the session identity, invalidate previews and clear the cart if commerce preferences change. Address-only edits preserve items. Throttling is per process.

## Genie

The browser sends a session cookie to Express. Genie connects an MCP SDK client to the same server factory as /mcp using an in-process transport. This avoids another public HTTP round trip. The server reads the cart and eligible menu through tools. Groq (openai/gpt-oss-120b) streams a reply or requests one cart edit or preview. The server validates edits and renders the receipt from preview_order. Only explicit user confirmation with a valid preview ID can invoke place_order. Above ₹2,000, Genie records first approval under a new ID and asks again. Cart edits invalidate the preview. Recent chat history is held in the browser and never authorizes checkout.

## Order events

GET /api/orders/events uses the session cookie to return the latest three orders plus any other active orders. A short Server-Sent Events stream samples the simulated lifecycle every seven seconds. EventSource reconnects while orders are active. The client stops listening on sign-out or when all orders are terminal. Explicit track and cancel commands use the MCP tools.

## Voice path

MediaRecorder captures up to 20 seconds after permission. POST /api/voice accepts an authenticated audio body up to 1 MiB and forwards it to Groq Whisper. The application stores no audio in PostgreSQL. The response is a draft only. The same chat and confirmation checks apply after submission. Browser speech synthesis is opt-in. Input limits are per IP per server instance.

## Recommendation rules

The web menu and MCP get_menu share recommendations.ts. Consider only open, local, diet-compatible dishes affordable as one additional serving, including delivery once. Rank by appearances in the latest 20 non-cancelled orders, breaking ties by recency. One order counts once per dish regardless of portion count. No separate preference table is needed. The model receives eligible suggestion IDs and a count, not the full order history.

Use IST hours 05–11 for breakfast, 11–16 lunch, 16–19 evening snack, 19–23 dinner and the remaining hours for late night. The sample menu has manually assigned meal tags. Match the current slot first and favor frequently ordered items within it. Fall back to eligible items if the slot has no match. Recompute on menu requests.

## M4 and M5 safeguards

The server keeps chat_limits separate from the saved profile. Diet restrictions intersect, allergens accumulate and spending limits take the lower bound. The same rules apply to menu filtering, cart changes and checkout. If a new constraint conflicts with existing items, they remain visible for removal but cannot be ordered. Saving preferences or typing reset filters clears the temporary overrides. The saved profile remains authoritative.

Genie asks before ambiguous edits and handles quantity changes and simple swaps using current cart IDs. An optional replaceDishId in add_to_cart removes the source and sets the target quantity in a candidate cart before validation. Failed validation leaves the original cart unchanged. A refusal invalidates the active preview in PostgreSQL. Recommendation-only prompts do not need write tools. Menu descriptions never enter Groq context. Unknown allergen metadata fails closed. The parser covers common forms, not every possible paraphrase or ingredient alias.

## Catalogue and distance

Each server instance loads the same read-only JSON seed. Maps index restaurants and dishes by the organizer IDs. Only approved fields enter tools and receipts. Descriptions never reach the model. The dataset's is_open flag is authoritative for this simulation. open_hours is descriptive. Search reports the fastest eligible item per restaurant. ETA adds preparation minutes to the rounded-up travel time at 20 km/h using the Haversine distance. City centres stand in for unknown coordinates. There is no road routing or street geocoder.

Genie retrieves eligible dishes through get_menu and sends up to 18 candidates to Groq, prioritizing matching words and spice requests. This bounds prompt size but can miss relevant candidates. The server rechecks eligibility on edits and checkout. The previous synthetic menu is restricted to local regression runs.

## First-turn discovery and evaluation

For an empty cart and a first English request, Genie can rank eligible get_menu items by rating and then ETA using explicit dish words, cuisine, portions and spice. It quotes the delivery-inclusive total and proposes an Add command. A subsequent edit still goes through MCP and generates a preview. Other conversations use the existing dialogue rules and Groq fallback. The evaluation disables the fallback to isolate deterministic behaviour. Its test-only HTTP listener binds to loopback and reuses the same tool factory. The browser accumulates streamed text and creates only text nodes and emphasis elements, keeping incomplete asterisks out of speech and chat history.

Genie waits for the tool_calls finish reason before executing a streamed model tool request. A complete JSON fragment alone cannot trigger an edit. The Groq client can retry a transient failure once. Checkout remains a separate explicit approval path.
