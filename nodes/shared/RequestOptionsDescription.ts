import type { INodeProperties } from 'n8n-workflow';

/**
 * Bifrost per-request options sent as x-bf-* headers. Shared by the Chat Model
 * sub-node and the inference node. Each header is documented upstream in
 * docs/providers/request-options.mdx and parsed in transports/bifrost-http/lib/ctx.go.
 */
export const bifrostRequestOptions: INodeProperties[] = [
	{
		displayName: 'Cache Key',
		name: 'cacheKey',
		type: 'string',
		default: '',
		description:
			'Custom semantic cache key (x-bf-cache-key). Requires the semantic cache plugin on the gateway.',
	},
	{
		displayName: 'Cache No Store',
		name: 'cacheNoStore',
		type: 'boolean',
		default: false,
		description:
			'Whether to serve cached hits without writing this response to the cache (x-bf-cache-no-store)',
	},
	{
		displayName: 'Cache Threshold',
		name: 'cacheThreshold',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
		default: 0.8,
		description:
			'Stricter semantic similarity threshold for this request, between 0 and 1 (x-bf-cache-threshold)',
	},
	{
		displayName: 'Cache TTL',
		name: 'cacheTtl',
		type: 'string',
		default: '',
		placeholder: '30m',
		description:
			'Cache entry time to live, as a duration (30s, 5m, 1h) or seconds (x-bf-cache-ttl)',
	},
	{
		displayName: 'Cache Type',
		name: 'cacheType',
		type: 'options',
		options: [
			{ name: 'Default', value: 'default', description: 'Direct match first, then semantic' },
			{ name: 'Direct', value: 'direct', description: 'Exact hash match only' },
			{ name: 'Semantic', value: 'semantic', description: 'Semantic similarity only' },
		],
		default: 'default',
		description: 'Limits the cache lookup to a single path (x-bf-cache-type)',
	},
	{
		displayName: 'Dimensions',
		name: 'dimensions',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: {},
		placeholder: 'Add Dimension',
		description:
			'Per-request dimensions forwarded to logs, traces and metrics (x-bf-dim-NAME headers)',
		options: [
			{
				displayName: 'Dimension',
				name: 'dimension',
				values: [
					{
						displayName: 'Name',
						name: 'key',
						type: 'string',
						default: '',
						placeholder: 'environment',
					},
					{ displayName: 'Value', name: 'value', type: 'string', default: '' },
				],
			},
		],
	},
	{
		displayName: 'Disable Content Logging',
		name: 'disableContentLogging',
		type: 'boolean',
		default: true,
		description:
			'Whether to keep request and response content out of the Bifrost logs (x-bf-disable-content-logging). Only honored when the gateway allows per-request content storage overrides.',
	},
	{
		displayName: 'Log Tags',
		name: 'logTags',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		default: {},
		placeholder: 'Add Tag',
		description: 'Labels stored on the request log entry (x-bf-lh-NAME headers)',
		options: [
			{
				displayName: 'Tag',
				name: 'tag',
				values: [
					{
						displayName: 'Name',
						name: 'key',
						type: 'string',
						default: '',
						placeholder: 'customer',
					},
					{ displayName: 'Value', name: 'value', type: 'string', default: '' },
				],
			},
		],
	},
	{
		displayName: 'MCP Clients to Include',
		name: 'mcpIncludeClients',
		type: 'string',
		default: '',
		placeholder: 'github, filesystem',
		description:
			'Comma-separated MCP clients whose tools Bifrost may inject into this request (x-bf-mcp-include-clients)',
	},
	{
		displayName: 'MCP Tools to Include',
		name: 'mcpIncludeTools',
		type: 'string',
		default: '',
		placeholder: 'github-create_issue',
		description:
			'Comma-separated MCP tools, in clientName-toolName format, that Bifrost may inject (x-bf-mcp-include-tools)',
	},
	{
		displayName: 'Project ID',
		name: 'projectId',
		type: 'string',
		default: '',
		description: 'Bifrost Enterprise project to attribute the request to, by identifier',
	},
	{
		displayName: 'Project Name',
		name: 'projectName',
		type: 'string',
		default: '',
		description:
			'Bifrost Enterprise project to attribute the request to, by name (x-bf-project-name)',
	},
	{
		displayName: 'Prompt ID',
		name: 'promptId',
		type: 'string',
		default: '',
		description:
			'Prompt from the Bifrost prompt repository to apply to the request. Requires the prompts plugin.',
	},
	{
		displayName: 'Prompt Version',
		name: 'promptVersion',
		type: 'string',
		default: '',
		description: 'Version of the Bifrost prompt to apply, latest when empty (x-bf-prompt-version)',
	},
	{
		displayName: 'Session Affinity',
		name: 'sessionAffinity',
		type: 'options',
		options: [
			{ name: 'Default', value: 'default' },
			{ name: 'Off', value: 'off' },
			{ name: 'On', value: 'on' },
		],
		default: 'default',
		description:
			'Whether the session decides provider and key routing for this request (x-bf-session-affinity)',
	},
	{
		displayName: 'Session ID',
		name: 'sessionId',
		type: 'string',
		default: '',
		description: 'Session identifier for provider and key stickiness and trace grouping',
	},
	{
		displayName: 'Session TTL',
		name: 'sessionTtl',
		type: 'string',
		default: '',
		placeholder: '30m',
		description: 'Session binding time to live, as a duration or seconds (x-bf-session-ttl)',
	},
	{
		displayName: 'Tag Workflow and Execution',
		name: 'tagExecution',
		type: 'boolean',
		default: true,
		description:
			'Whether to tag every request with the workflow name and ID as Bifrost dimensions and the execution ID as a log label, so logs and costs can be grouped by workflow',
	},
];
