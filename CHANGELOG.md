# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.1.3] - 2026-12-21

Changes requested by the n8n Creator Portal review. Existing workflows and credentials keep
working.

### Changed

- The nodes are in the Development category only. The AI category needs AI subcategories,
  which the codex files do not set.
- The Bifrost node declares the resources of each credential as literal lists, so the scanner
  sees that it uses one credential at a time.
- The Event Source of the Bifrost Trigger is marked as required.
- The package description and the Bifrost API credential no longer mention the Bifrost Chat
  Model, removed in 1.1.2.
- Development: `@n8n/node-cli` 1.6.5, whose lint runs the rules of the n8n community package
  scanner.

## [1.1.2] - 2026-12-10

Changes requested by the n8n Creator Portal review.

### Changed

- **Breaking**: the Bifrost Admin node is merged into the Bifrost node. Its resources are now in
  the Resource list of the Bifrost node, which uses the Bifrost Management API credential for
  them. The Model resource of the administration is renamed Model Catalog, and its Custom API
  Call is renamed Custom Management API Call. Replace each Bifrost Admin node with a Bifrost
  node and select the same resource and operation.
- **Breaking**: the Bifrost Polling Trigger is merged into the Bifrost Trigger. Set **Event
  Source** to Polling to get the polling events.
- Video, File, Batch and Container List and Container List Files have **Return All** and
  **Limit**, and follow the `after` cursor in the node. The After field is removed.
- Enterprise-only operations state the requirement in their description instead of a notice.
- The credentials have no default Base URL.
- The Bifrost Trigger reports an error when Bifrost fails to delete its webhook endpoint. A
  404 still counts as deleted.

### Removed

- **Breaking**: the Bifrost Chat Model. Use the built-in OpenAI Chat Model with the base URL
  `<bifrost url>/v1` and a virtual key.

## [1.1.1] - 2026-12-02

### Changed

- Bifrost Admin: the node creator lists each action once (it showed 673 entries for 378
  operations). The Edition selector is removed: Enterprise-only resources and operations are
  labelled *(Enterprise)* instead. Existing workflows keep working.

## [1.1.0] - 2026-12-02

### Added

- The Bifrost node tags every request with the workflow and execution, like the Chat Model,
  and the option can be turned off in Bifrost Options.
- Metadata filters on the Bifrost Admin log operations (list, stats, histograms, rankings,
  dashboard) and on the New Log Entry trigger, to break usage and cost down per workflow.

### Changed

- The workflow name and ID are sent as Bifrost dimensions (`x-bf-dim-workflow`,
  `x-bf-dim-workflow-id`) instead of log labels, so they also reach traces and metrics. The
  execution ID stays a log label. Log metadata keys are unchanged.

## [1.0.1] - 2026-12-01

### Changed

- Improvements.

## [1.0.0] - 2026-12-01

First release, for Bifrost v2.7.0.

### Added

- **Bifrost API** (inference, virtual key) and **Bifrost Management API** (admin username and
  password, Enterprise management API key, or none) credentials, with custom headers and a
  base URL that keeps a base path.
- **Bifrost Chat Model** sub-node for AI Agents and chains: fallback models, reasoning effort,
  JSON output, semantic cache, sessions, log tags, dimensions, projects, prompts, MCP tool
  filtering, content logging control, and workflow and execution tags on every request.
- **Bifrost** node for every inference route: chat, responses, text, embeddings, rerank,
  images, audio, OCR, video, files, batches, containers, async jobs, MCP tool execution,
  models and custom API calls, with binary input and output.
- **Bifrost Admin** node, 378 operations in 43 resources generated from the Bifrost OpenAPI
  spec through a curated mapping, with an OSS / Enterprise edition selector, a clear message
  when an Enterprise operation hits an OSS gateway, dropdowns for providers, virtual keys,
  teams, customers, MCP clients and webhook endpoints, automatic pagination, and
  GET-merge-PUT on the routes that replace a whole object (config, providers and others).
- **Bifrost Trigger**: registers a Bifrost webhook endpoint and starts the workflow on
  `async_job.completed` and `async_job.failed`, with Standard Webhooks signature verification.
- **Bifrost Polling Trigger**: new log entries, new MCP tool calls, new audit events
  (Enterprise), failed webhook deliveries, and virtual key budget thresholds.
- Smoke tests on an in-process mock gateway (every admin operation included), a Chat Model
  end-to-end test, live tests against a real gateway, and example workflows.
