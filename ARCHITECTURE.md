# Local prototype

```mermaid
flowchart LR
  Client -->|POST /api/eval/token| Express
  Client -->|Bearer token on /mcp| Express
  Express --> SDK[MCP tools]
  SDK --> Commerce
  Commerce --> Cart
  Commerce --> Orders
  Commerce --> Fixtures
```

Each token selects one profile, cart, outstanding preview and order map. Tools never accept a user ID. A cart maps dish IDs to absolute quantities. Orders keep a receipt and creation timestamp. Status advances one stage per minute when read. Cancellation stops when preparation begins.

An edit validates a candidate cart before replacing the old one. Preview records a five-minute ID and receipt snapshot. Checkout recomputes the receipt, matches the ID and snapshot, and consumes the preview in the same synchronous operation. A client flag signals extra approval above ₹2,000. The client still has to obtain real consent. Genie must enforce that interaction.

The in-memory design supports local tests only. Production needs transactional confirmation consumption, persistent per-user data and token management. Demo assumptions include a 20 km/h travel speed, fixed fee, single restaurant, whole rupees and limited allergen aliases. Revisit them against official data.
