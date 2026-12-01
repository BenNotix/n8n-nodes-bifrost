# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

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
