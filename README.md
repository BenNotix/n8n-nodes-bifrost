![n8n-nodes-bifrost: Bifrost, the LLM gateway, inside n8n workflows](https://raw.githubusercontent.com/BenNotix/n8n-nodes-bifrost/main/.github/assets/banner.png)

# n8n-nodes-bifrost

[![npm version](https://img.shields.io/npm/v/n8n-nodes-bifrost.svg)](https://www.npmjs.com/package/n8n-nodes-bifrost)
[![license](https://img.shields.io/npm/l/n8n-nodes-bifrost.svg)](LICENSE.md)

n8n community nodes for **[Bifrost](https://github.com/maximhq/bifrost)**, the open-source LLM gateway. They make Bifrost a full model provider inside n8n and let you run a Bifrost instance from your workflows: inference, governance, observability, MCP and the Bifrost Enterprise features.

The package ships five nodes:

| Node | What it does |
| --- | --- |
| **Bifrost Chat Model** | Chat Model sub-node for AI Agents and chains, with fallbacks, semantic cache, sessions, log tags and MCP tool filtering |
| **Bifrost** | Every inference route: chat, responses, text, embeddings, rerank, images, audio, OCR, video, files, batches, containers, async jobs, models |
| **Bifrost Admin** | Administration of the gateway: 378 operations generated from the Bifrost OpenAPI spec, OSS and Enterprise |
| **Bifrost Trigger** | Starts a workflow when an async job completes or fails (signed Bifrost webhooks, registered automatically) |
| **Bifrost Polling Trigger** | Starts a workflow on new logs, MCP tool calls, audit events, failed webhook deliveries or budget thresholds |

Supported Bifrost version: **v2.7.0** (`transports/v2.7.0`). Works with any Bifrost gateway, OSS or Enterprise.

[Installation](#installation) · [Credentials](#credentials) · [Chat Model](#chat-model) · [Bifrost (inference)](#bifrost-inference) · [Bifrost Admin](#bifrost-admin) · [Triggers](#triggers) · [Use with AI agents and MCP](#use-with-ai-agents-and-mcp) · [Usage examples](#usage-examples) · [Known limitations](#known-limitations) · [Development](#development)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation.

Self-hosted n8n: **Settings > Community Nodes > Install** and enter `n8n-nodes-bifrost`.

The package has no runtime dependency.

## Credentials

Two credentials keep inference and administration apart, so a workflow that only calls models never holds admin rights.

### Bifrost API (inference)

Used by the Chat Model and the Bifrost node, on the `/v1` routes.

| Field | Description |
| --- | --- |
| Base URL | Address of the gateway, for example `https://bifrost.example.com` (default `http://localhost:8080`). A base path is kept, the scheme defaults to https and a trailing slash is ignored. |
| Virtual Key | A Bifrost virtual key (`sk-bf-...`), sent as `Authorization: Bearer`. Optional when the gateway does not enforce authentication on inference, but needed for budgets, rate limits and per-key routing. |
| Custom Headers | Extra headers on every request, for example `CF-Access-Client-Id` / `CF-Access-Client-Secret` behind Cloudflare Access |
| Ignore SSL Issues | Accept self-signed certificates (not applied to the Chat Model) |

The credential test calls `GET /v1/models`.

### Bifrost Management API (administration)

Used by Bifrost Admin and both triggers, on the `/api` routes.

| Field | Description |
| --- | --- |
| Base URL | Same as above |
| Authentication | **Admin Username and Password** (HTTP Basic), **Management API Key (Enterprise)** (Bearer), **Setup Token** (an OSS gateway with dashboard auth disabled and a setup token, sent as `X-Bifrost-Setup-Token`), or **None** for a gateway that leaves its management API open |
| Custom Headers, Ignore SSL Issues | Same as above |

The credential test calls `GET /api/session/me`. A virtual key is **not** accepted on `/api` routes. On Bifrost Enterprise the credential also needs the RBAC permissions of the operations you call, otherwise Bifrost answers 403.

## Chat Model

Connect **Bifrost Chat Model** to the Chat Model input of an AI Agent, a chain or an LLM node. It goes through Bifrost's OpenAI-compatible `/v1/chat/completions`, so any provider configured on the gateway can serve it, tool calling included. n8n tracing and failure handling work as with the built-in models.

- **Model**: picked from `GET /v1/models` (IDs in `provider/model` form) or typed by ID.
- **Options**: temperature, max tokens, top P, frequency and presence penalties, reasoning effort, JSON response format, timeout, max retries, and **Fallback Models**: a comma-separated `provider/model` list Bifrost tries in order when the primary model fails.
- **Bifrost Options** (sent as `x-bf-*` headers, see [request options](https://docs.getbifrost.ai/providers/request-options)):

| Option | Header |
| --- | --- |
| Cache Key, Cache TTL, Cache Threshold, Cache Type, Cache No Store | `x-bf-cache-key`, `x-bf-cache-ttl`, `x-bf-cache-threshold`, `x-bf-cache-type`, `x-bf-cache-no-store` |
| Session ID, Session TTL, Session Affinity | `x-bf-session-id`, `x-bf-session-ttl`, `x-bf-session-affinity` |
| Log Tags (name/value pairs) | `x-bf-lh-NAME`, stored in the log entry metadata |
| Dimensions (name/value pairs) | `x-bf-dim-NAME`, forwarded to logs, traces and metrics |
| Project ID, Project Name (Enterprise) | `x-bf-project-id`, `x-bf-project-name` |
| Prompt ID, Prompt Version (prompts plugin) | `x-bf-prompt-id`, `x-bf-prompt-version` |
| MCP Clients to Include, MCP Tools to Include | `x-bf-mcp-include-clients`, `x-bf-mcp-include-tools` |
| Disable Content Logging | `x-bf-disable-content-logging` |
| Tag Workflow and Execution (on by default) | `x-bf-dim-workflow`, `x-bf-dim-workflow-id`, `x-bf-lh-execution` |

### Analytics per workflow

With **Tag Workflow and Execution** (on by default, in the Chat Model and the Bifrost node), every request carries the workflow name and ID as Bifrost **dimensions** and the execution ID as a **log label**. A single credential and virtual key can then serve every workflow, and Bifrost still tells them apart:

- In the Bifrost logs, each entry gets `workflow`, `workflow-id` and `execution` in its metadata.
- Dimensions also reach OpenTelemetry and Datadog spans, and Prometheus when `workflow` is declared as a custom label. The execution ID stays a log label on purpose: one value per run would flood metrics.
- **Bifrost Admin > Log** (List, Stats, histograms, rankings, dashboard) and the **New Log Entry** trigger filter on metadata: add a **Metadata** filter `workflow` = `My workflow` to get the requests, tokens and cost of one workflow.

Calls made outside these nodes (the built-in OpenAI nodes pointed at Bifrost, n8n Agents) cannot send per-workflow headers: route them through the Bifrost nodes to keep this breakdown.

**Embeddings**: the n8n AI SDK for community nodes has no embeddings provider yet, so there is no Embeddings sub-node. Use **Bifrost > Embedding > Create**, or the built-in **Embeddings OpenAI** node with a custom base URL set to `<bifrost url>/v1` and your virtual key as the API key.

## Bifrost (inference)

Credential: Bifrost API. Usable as an AI agent tool. Responses keep Bifrost's `extra_fields` (provider, resolved model, latency, fallback and cache details). Requests are never streamed. Every request is tagged with the workflow and execution (see [Analytics per workflow](#analytics-per-workflow)). Generation operations accept the same **Bifrost Options** as the Chat Model and an **Additional Body Fields (JSON)** escape hatch for provider-specific parameters.

| Resource | Operations | Routes |
| --- | --- | --- |
| Chat | Complete (messages or JSON, tools, tool choice, JSON object or JSON Schema output, fallbacks) | `POST /v1/chat/completions` |
| Response | Create, Get, Delete, Cancel, List Input Items, Compact, Count Tokens | `/v1/responses*` |
| Text | Complete | `POST /v1/completions` |
| Embedding | Create (single text, one text per line, or JSON) | `POST /v1/embeddings` |
| Rerank | Rerank | `POST /v1/rerank` |
| Image | Generate, Edit, Variation (binary input and output) | `/v1/images/*` |
| Audio | Speech (binary output), Transcribe (binary input) | `/v1/audio/*` |
| OCR | Extract (binary file or URL, PDF or image) | `POST /v1/ocr` |
| Video | Generate, Edit, Remix, Get, List, Download (binary), Delete | `/v1/videos*` |
| File | Upload (binary), List, Get, Download (binary), Delete | `/v1/files*` |
| Batch | Create (uploaded file or inline requests), List, Get, Cancel, Get Results | `/v1/batches*` |
| Container | Create, List, Get, Delete, Create File, List Files, Get File, Download File, Delete File | `/v1/containers*` |
| Async Job | Submit (chat, text, embeddings, responses, rerank, OCR, image generation and edit, speech), Get | `/v1/async/*` |
| Model | List, Get | `GET /v1/models` |
| MCP Tool | Execute (chat or Responses format) | `POST /v1/mcp/tool/execute` |
| Custom API Call | Any method and path on the gateway, JSON, text or binary response | any route, native provider routes (`/anthropic`, `/genai`, `/bedrock`...) included |

Images come back as binary files when the provider returns base64 data (set **Return As** to force base64 or URLs). Custom API Call refuses an absolute URL on another host, so the virtual key never leaves the gateway. Video IDs use Bifrost's `id:provider` form. Files, batches and containers live at the provider, so those operations ask for it.

## Bifrost Admin

Credential: Bifrost Management API. Usable as an AI agent tool.

The node is generated from the Bifrost OpenAPI spec of the supported version (`scripts/openapi.json`), through a curated mapping (`scripts/operations.map.mts`). Each operation exposes its path parameters and required fields directly, the other query and body fields under **Filters** or **Additional Fields**, and nested objects through a **Body (JSON)** field merged last. Lists have **Return All** and **Limit** and page through `limit` / `offset` automatically. Provider, virtual key, team, customer, MCP client and webhook endpoint IDs can be picked from a list.

**Enterprise operations**: resources and operations that only Bifrost Enterprise documents are labelled *(Enterprise)* in the node. An Enterprise operation also shows a notice, and on an OSS gateway its 404 (or 403) is reported as *This operation requires Bifrost Enterprise*. Enterprise operations are the ones tagged Enterprise in the spec or absent from its OSS edition. Deprecated routes and routes marked for removal are not exposed.

**Safe updates**: `PUT /api/config` replaces the whole `client_config` (an omitted field is reset, which can for example turn `enforce_auth_on_inference` off), and `PUT /api/providers/{provider}` replaces `network_config` and `concurrency_and_buffer_size`. Other updates behave the same way (provider keys, webhook endpoints, relays, user agent mappings, circuit breaker policies, API keys, proxy config, complexity analyzer, Warp, news feed settings, adaptive routing, A2A agents). All these **Update** operations therefore read the current object (from the list when there is no single-object route), merge only the fields you give, and send back the fields the route accepts. Their **Changes (JSON)** field takes just what changes, for example `{"client_config": {"drop_excess_requests": true}}`.

<!-- admin-operations:start -->
<!-- Generated by scripts/generate.mts from scripts/operations.map.mts -->

| Resource | Operations (OSS and Enterprise) | Enterprise only |
| --- | --- | --- |
| Provider | List, Get, Create, Update, Delete, Refresh Models, List All Keys, List Governance, Update Governance, Delete Governance | - |
| Provider Key | List, Get, Create, Update, Delete, Refresh Models | - |
| Virtual Key | List, Get, Create, Update, Delete, Rotate, Bulk Rotate, Get Quota, Set Budget Override, Delete Budget Override | List Users, Attach Users, Detach User |
| Team | List, Get, Create, Update, Delete | List Members, Add Member, Remove Member, List Customers, Attach Customer, Detach Customer |
| Customer | List, Get, Create, Update, Delete | List Teams, List Business Units |
| Budget and Rate Limit | List Budgets, List Rate Limits | Approve Budget Request |
| Routing Rule | List, Get, Create, Update, Delete | - |
| Model Router | List, Get, Create, Update, Delete, Classify, Set Targets, Set Routing, Reset, Get Status, Retry Warmup, Add Phrases, Get Defaults, List Suggestions, Get Suggestion, Update Suggestion Status, List Suggestion Runs, Start Suggestion Run, Estimate Suggestion Run, Cancel Suggestion Run, Test Suggestion Phrases, Replay Suggestion Impact | - |
| Complexity Analyzer | Get Config, Update Config, Reset Config, Get Status, Retry Warmup, List Generations, Delete Generation | - |
| Model Config | List, Get, Create, Update, Delete | - |
| Pricing Override | List, Create, Update, Delete | - |
| Model | List, Details, Newest, Parameters, List Base Models, Force Pricing Sync, Upsert Catalog Entries, List Datasheet Entries, Get Datasheet Entry, Save Datasheet Override, Delete Datasheet Override | - |
| MCP Client | List, Create, Update, Delete, Reconnect, Refresh Tools, Get OpenAPI Spec, Preview OpenAPI Spec, List Sessions, Revoke Session, Refresh Session | - |
| MCP Library | List, Create, Delete, Get Filter Data, Force Sync | - |
| Virtual MCP | List, Get, Create, Update, Delete, Attach Virtual Key, Detach Virtual Key | - |
| Plugin | List, Get, Create, Update, Delete, List Built-In, List Loaded | - |
| Log | List, Get, Get Trace, Search by Meaning, Stats, Dashboard, Histogram, Cost Histogram, Cost by Dimension Histogram, Cost by Provider Histogram, Latency Histogram, Latency by Dimension Histogram, Latency by Provider Histogram, Token Histogram, Token by Dimension Histogram, Token by Provider Histogram, Throughput Histogram, Throughput by Provider Histogram, Model Histogram, Model Rankings, Rankings by Dimension, Get Filter Data, Dropped Requests, Get Session, Get Session Summary, Delete, Recalculate Cost, Recalculate Cost Status, Cancel Recalculate Cost | User Rankings |
| MCP Log | List, Get, Stats, Top Tools, Histogram, Cost Histogram, Latency Histogram, Get Filter Data, Delete | - |
| User Agent Mapping | List, Create, Update, Delete | - |
| Cache | Clear by ID, Clear by Key | - |
| Prompt Folder | List, Get, Create, Update, Delete | - |
| Prompt | List, Get, Create, Update, Delete, List Versions, Create Version, Get Version, Delete Version, List Sessions, Create Session, Get Session, Update Session, Rename Session, Commit Session, Delete Session | - |
| Webhook Endpoint | List, Get, Create, Update, Delete, Test, Rotate Secret, List Deliveries, Search Deliveries, Redeliver | - |
| Config | Get, Update, Get Proxy Config, Update Proxy Config, Update Metadata | - |
| Feature Flag | List, Update | - |
| System | Health, Version, Who Am I, Is Auth Enabled, Metrics, List Notifications, Create Notification, List Background Jobs, Cancel Background Job | - |
| Skill | List, Get, Create, Update, Delete, List Versions, Shift Version, Get Catalog Version, Bump Catalog Version, Download, Download All, Clean Up Orphan Files | - |
| Agent (A2A) | List, Get, Create, Update, Delete, Inspect, List History, Get History Entry, History Stats, History Histogram, Top, Get History Filter Data, Delete History, List Push Configs, Delete Push Config | - |
| Relay | List, Get, Create, Update, Delete, Fetch OpenAPI Spec, Preview Usage | List Access Profiles |
| Relay Log | List, Get, Stats, Histogram, Top Endpoints, Get Filter Data, Delete | - |
| News Feed | List, Create, Update, Delete, List Items, Get Settings, Update Settings | - |
| Warp | Get Config, Update Config, List Conversations, Get Conversation, Delete Conversation, Get Log Index Status, Start Embedding Backfill, Get Embedding Backfill Status, Cancel Embedding Backfill, Start Topic Clustering, Get Topic Clustering Status, Cancel Topic Clustering | - |
| OAuth | Get Config Status, Revoke Config, List Sessions, Revoke Session | - |
| User | - | List, Get, Get by Email, Create, Delete, Assign Role, List Teams, Set Teams, List Virtual Keys, List Virtual Keys by Email, Add Virtual Key, List Projects, Get Limits, Get My Limits, Get My Permissions, Get My Virtual Key Policy, List Access Profiles, Detach Access Profile, Delete Access Profile Virtual Key, Set Access Profile Budget Override, Delete Access Profile Budget Override |
| Role and Permission | - | List, Get, Create, Update, Delete, Get Role Permissions, Set Role Permissions, List Resources, List Operations, List Permissions |
| API Key | - | List, Get, Create, Update, Delete |
| Audit Log | - | List, Get, Get Filter Data, Export, Verify Signature |
| Business Unit | - | List, Get, Create, Update, Delete, List Customers, Attach Customer, Detach Customer, List Users, Assign User, Remove User, Create Governance, Update Governance, Delete Governance |
| Project | - | List, Get, Create, Update, Delete, List Members, Add Members, Update Member, Remove Member |
| Access Profile | - | List, Get, Create, Update, Delete, Activate, Deactivate, Clone, Propagate, Attach Roles, Detach Role, List Versions, Get Version, List Audit Logs, List Profile Audit Logs |
| Circuit Breaker | - | List Policies, Create Policy, Update Policy, Delete Policy, Get State |
| Adaptive Routing | - | Get Config, Update Config |
| Vault | - | Flush Cache |

<!-- admin-operations:end -->

**Custom API Call** reaches any other management route.

## Triggers

### Bifrost Trigger

Starts the workflow when an async inference job reaches a terminal state, using Bifrost's [webhooks](https://docs.getbifrost.ai/features/webhooks):

- On activation the node registers a Bifrost webhook endpoint (`POST /api/webhooks`) named after the **Endpoint Name** parameter and pointing at the workflow, and deletes it on deactivation. Test runs in the editor use the same name with a `-test` suffix, so they never touch the production endpoint. An existing endpoint of the same name is reused only if it already points at this workflow; one that delivers elsewhere is left alone and the activation fails with a clear message.
- **Events**: `async_job.completed` and `async_job.failed` (the event types of Bifrost v2.7.0).
- Every delivery is verified against the endpoint signing secret, in the [Standard Webhooks](https://www.standardwebhooks.com/) format: HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{body}`, constant-time comparison, deliveries older or newer than 5 minutes rejected. A delivery that fails verification gets a 401 and does not start the workflow. A retried delivery (same `webhook-id`) starts it only once.
- Options: **Include Response** (inline the job response, on by default), **Allow Private Network** (automatic for plain http and private hosts; Bifrost only accepts it from an authenticated admin), **Max Retries**, **Signature Tolerance**.

Typical use: **Bifrost > Async Job > Submit** with **Webhook Endpoint Name** set to the trigger's endpoint name, then this trigger receives the result:

```json
{
  "event": "async_job.completed",
  "created_at": "2026-12-01T10:00:00Z",
  "data": {
    "job_id": "1e89b165-...",
    "request_type": "chat_completion",
    "status": "completed",
    "status_code": 200,
    "result_url": "/v1/async/chat/completions/1e89b165-...",
    "response": { "choices": [ ... ] }
  },
  "webhook_id": "msg_..."
}
```

When the response is too large to inline (`response_omitted`), fetch it with **Bifrost > Async Job > Get**.

### Bifrost Polling Trigger

Polls the management API and emits each new element once. A timestamp cursor and the IDs already emitted are kept in the workflow static data, and every poll re-reads the 5 minutes before the cursor, so rows written late are not skipped. Log entries and MCP tool calls still `processing` are held back and emitted once they finish (within that window). The first poll after activation only records what already exists.

| Event | Source | Filters |
| --- | --- | --- |
| New Log Entry | `GET /api/logs` | status, providers, models, virtual keys, teams, customers, minimum cost, minimum latency, metadata (for example the workflow) |
| New MCP Tool Call | `GET /api/mcp-logs` | tools, servers, status, virtual keys, minimum latency |
| New Audit Event (Enterprise) | `GET /api/governance/audit-logs` | action, outcome, severity, event name, target type |
| Webhook Delivery Failed | `GET /api/webhooks/deliveries` | outcomes (failed attempts only by default), endpoints, events |
| Budget Threshold Reached | `GET /api/governance/virtual-keys` | threshold in %, team, customer |

**Budget Threshold Reached** compares each virtual key budget's `current_usage` with its effective limit (`max_limit` plus any active override) and fires once per crossing; it fires again after the budget resets.

## Use with AI agents and MCP

Both action nodes are usable as AI agent tools. For MCP there is no dedicated node, because n8n already has **MCP Client Tool**:

- **An n8n agent using the MCP tools Bifrost aggregates**: MCP Client Tool on `<bifrost url>/mcp` (or `/mcp/{slug}` for a virtual MCP server), with an `Authorization: Bearer <virtual key>` header.
- **An n8n agent administering Bifrost**: MCP Client Tool on `<bifrost url>/v1/mcp` with the management credential (admin Basic auth or a management API key). A virtual key is refused there.
- **n8n workflows exposed as tools inside Bifrost**: build them with n8n's **MCP Server Trigger**, then register its URL as an MCP client in Bifrost with **Bifrost Admin > MCP Client > Create**.

In the Chat Model and the Bifrost node, **MCP Clients to Include** and **MCP Tools to Include** limit the MCP tools Bifrost injects into a request.

## Usage examples

Importable workflows in [`examples/`](examples):

| Workflow | What it shows |
| --- | --- |
| [`ai-agent-with-fallbacks.json`](examples/ai-agent-with-fallbacks.json) | AI Agent on the Bifrost Chat Model with fallback models, semantic cache and log tags |
| [`async-job-webhook.json`](examples/async-job-webhook.json) | Submit an async chat completion, receive the result through the Bifrost Trigger |
| [`scheduled-virtual-key-rotation.json`](examples/scheduled-virtual-key-rotation.json) | Rotate the virtual keys of a team every month |
| [`weekly-cost-report.json`](examples/weekly-cost-report.json) | Weekly usage and cost report per model |
| [`budget-alert-slack.json`](examples/budget-alert-slack.json) | Slack alert when a virtual key budget passes 80% |

## Known limitations

- Requests are never streamed: n8n waits for complete responses.
- The Chat Model uses its own HTTP client: **Ignore SSL Issues** does not apply to it.
- No Embeddings sub-node until the n8n AI SDK supports embeddings (see [Chat Model](#chat-model)).
- Async Job Submit covers the request types with a JSON body; audio transcription and image variation jobs need multipart uploads and go through **Custom API Call**.
- Bifrost Admin exposes JSON routes only; multipart uploads (skill files) and browser flows (OAuth consent, login) are left out. Operations missing from the mapping are reachable with **Custom API Call**.
- The Bifrost Trigger needs a management credential allowed to create webhook endpoints; private-network delivery URLs need an authenticated admin on the Bifrost side.
- Validated against Bifrost v2.7.0. Newer gateways keep working for unchanged routes; new routes arrive with a regenerated release.

## Development

```bash
npm ci
npm run build
npm run lint
```

| Command | What it does |
| --- | --- |
| `npm run generate` | Regenerates the Bifrost Admin descriptions, the provider list and the README table from `scripts/openapi.json` and `scripts/operations.map.mts` |
| `npm run generate -- --check` | Fails when the committed generated files differ (run in CI) |
| `npm run test:smoke` | Runs every node from `dist/` against an in-process mock gateway (every admin operation included) |
| `npm test` | Chat Model end-to-end test with the real n8n LangChain adapter |
| `npm run test:live` | Live tests against a real gateway (see below) |
| `npm run dev` | Starts n8n with the nodes loaded |

**Releasing**: set `version` in `package.json`, add the CHANGELOG entry, commit, then push a tag with the same version (`git tag 1.0.0 && git push origin 1.0.0`). The Publish workflow checks that the tag matches, runs the build and tests, and publishes to npm with a provenance attestation, which needs the repository to be public. Do not run `npm run release` locally: it bumps the version and rewrites the CHANGELOG.

**Upgrading Bifrost**: replace `scripts/openapi.json` and `scripts/openapi-oss.json` with `docs/openapi/openapi.json` and `docs/openapi/openapi-oss.json` from the new `transports/vX.Y.Z` tag of [maximhq/bifrost](https://github.com/maximhq/bifrost), run `npm run generate` and review the diff.

**Live tests** run OSS operations against a real gateway configured through environment variables (or a local `.env.live` file, never committed; see `.env.live.example`): `BIFROST_URL`, `BIFROST_ADMIN_USER`, `BIFROST_ADMIN_PASSWORD`, and optionally `BIFROST_VK` and `BIFROST_LIVE_MODEL` for inference. Every object they create is named `n8n-test-*` and deleted afterwards. `node scripts/local-gateway.mjs` starts such a disposable gateway (official `maximhq/bifrost:v2.7.0` image on port 18080), creates its admin and writes `.env.live`; `node scripts/local-gateway.mjs stop` removes it. With `BIFROST_LIVE_LOCAL=1`, on a disposable local gateway such as the official `maximhq/bifrost` Docker image, they also register an `openai` provider backed by an in-process mock, so inference, the Chat Model, async jobs, signed webhook deliveries and polling run end to end without any provider key.

## Version history

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE.md)

## Disclaimer

This is a community project. It is not affiliated with, endorsed by or supported by Maxim AI, the maintainers of Bifrost. Bifrost is a trademark of its respective owner.
