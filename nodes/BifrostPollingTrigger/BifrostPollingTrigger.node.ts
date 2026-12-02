import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import {
	bifrostApiRequest,
	bifrostApiRequestAllItems,
	splitList,
} from '../shared/GenericFunctions';

type EventName =
	'newLog' | 'newMcpToolCall' | 'newAuditEvent' | 'webhookDeliveryFailed' | 'budgetThreshold';

/** A time-ordered Bifrost list polled with a timestamp cursor. */
interface Stream {
	path: string;
	itemsKey: string;
	timeField: string;
	/** Query parameter carrying the lower time bound */
	sinceParam: string;
	/** Fixed query parameters for oldest-first order, or undefined when the route only lists newest first */
	ascending?: IDataObject;
	descending: IDataObject;
	pagination: 'offset' | 'page';
	enterprise?: boolean;
	filters: (filters: IDataObject) => IDataObject;
	/** Still running: not emitted yet, picked up again once it settles */
	pending?: (item: IDataObject) => boolean;
	/** Client-side filter on top of the query (whole delivery groups come back) */
	accept?: (item: IDataObject, filters: IDataObject) => boolean;
}

/**
 * Every poll re-reads this window before the cursor: a request that was still
 * running is emitted when it finishes, and late-written rows are not skipped.
 */
const SETTLE_WINDOW_MS = 5 * 60 * 1000;
const MAX_SEEN = 5000;
const DEFAULT_FAILED_OUTCOMES = 'retryable_failure,permanent_failure,exhausted';

function commaFilters(filters: IDataObject, names: string[]): IDataObject {
	const qs: IDataObject = {};
	for (const name of names) {
		const list = splitList(filters[name]);
		if (list.length > 0) qs[name] = list.join(',');
	}
	return qs;
}

function numberFilters(filters: IDataObject, names: string[]): IDataObject {
	const qs: IDataObject = {};
	for (const name of names) {
		if (typeof filters[name] === 'number' && (filters[name] as number) > 0)
			qs[name] = filters[name];
	}
	return qs;
}

/** Log metadata filters (metadata_KEY=value), e.g. the workflow tag set by the n8n Bifrost nodes. */
function metadataFilters(filters: IDataObject): IDataObject {
	const qs: IDataObject = {};
	const entries = (
		filters.metadata as { filter?: Array<{ key?: string; value?: string }> } | undefined
	)?.filter;
	for (const entry of entries ?? []) {
		const key = (entry.key ?? '').trim();
		if (key !== '') qs[`metadata_${key}`] = entry.value ?? '';
	}
	return qs;
}

const STREAMS: Record<Exclude<EventName, 'budgetThreshold'>, Stream> = {
	newLog: {
		path: '/api/logs',
		itemsKey: 'logs',
		timeField: 'timestamp',
		sinceParam: 'start_time',
		ascending: { sort_by: 'timestamp', order: 'asc' },
		descending: { sort_by: 'timestamp', order: 'desc' },
		pagination: 'offset',
		filters: (filters) => ({
			...commaFilters(filters, [
				'status',
				'providers',
				'models',
				'virtual_key_ids',
				'team_ids',
				'customer_ids',
			]),
			...numberFilters(filters, ['min_cost', 'min_latency']),
			...metadataFilters(filters),
		}),
		pending: (item) => item.status === 'processing',
	},
	newMcpToolCall: {
		path: '/api/mcp-logs',
		itemsKey: 'logs',
		timeField: 'timestamp',
		sinceParam: 'start_time',
		ascending: { sort_by: 'timestamp', order: 'asc' },
		descending: { sort_by: 'timestamp', order: 'desc' },
		pagination: 'offset',
		filters: (filters) => ({
			...commaFilters(filters, ['tool_names', 'server_labels', 'status', 'virtual_key_ids']),
			...numberFilters(filters, ['min_latency']),
		}),
		pending: (item) => item.status === 'processing',
	},
	newAuditEvent: {
		path: '/api/governance/audit-logs',
		itemsKey: 'audit_logs',
		timeField: 'eventTime',
		sinceParam: 'start_date',
		ascending: { sort_by: 'event_time', sort_order: 'asc' },
		descending: { sort_by: 'event_time', sort_order: 'desc' },
		pagination: 'page',
		enterprise: true,
		filters: (filters) => {
			const qs: IDataObject = {};
			for (const name of ['action', 'outcome', 'severity', 'event_name', 'target_type']) {
				if (typeof filters[name] === 'string' && filters[name] !== '') qs[name] = filters[name];
			}
			return qs;
		},
	},
	webhookDeliveryFailed: {
		path: '/api/webhooks/deliveries',
		itemsKey: 'deliveries',
		timeField: 'created_at',
		sinceParam: 'start_time',
		descending: {},
		pagination: 'offset',
		filters: (filters) => ({
			outcomes: splitList(filters.outcomes ?? DEFAULT_FAILED_OUTCOMES).join(','),
			...commaFilters(filters, ['endpoint_ids', 'events']),
		}),
		accept: (item, filters) =>
			splitList(filters.outcomes ?? DEFAULT_FAILED_OUTCOMES).includes(String(item.outcome)),
	},
};

function timeOf(item: IDataObject, field: string): number {
	const value = item[field];
	const time = typeof value === 'number' ? value : Date.parse(String(value ?? ''));
	return Number.isFinite(time) ? time : 0;
}

async function fetchPage(
	context: IPollFunctions,
	stream: Stream,
	qs: IDataObject,
	limit: number,
	position: number,
): Promise<IDataObject[]> {
	const pageQs: IDataObject = { ...qs, limit };
	if (stream.pagination === 'offset') pageQs.offset = position;
	else pageQs.page = Math.floor(position / limit) + 1;
	const response = await bifrostApiRequest.call(
		context,
		'bifrostManagementApi',
		'GET',
		stream.path,
		{
			qs: pageQs,
			enterprise: stream.enterprise,
		},
	);
	return (response[stream.itemsKey] as IDataObject[] | null | undefined) ?? [];
}

/** Items of a stream from `since` on, oldest first. */
async function readSince(
	context: IPollFunctions,
	stream: Stream,
	base: IDataObject,
	since: number,
): Promise<IDataObject[]> {
	const pageSize = 100;
	const qs = { ...base, [stream.sinceParam]: new Date(Math.max(since, 0)).toISOString() };
	const collected: IDataObject[] = [];
	if (stream.ascending) {
		for (let page = 0; page < 200; page++) {
			const items = await fetchPage(
				context,
				stream,
				{ ...qs, ...stream.ascending },
				pageSize,
				page * pageSize,
			);
			collected.push(...items);
			if (items.length < pageSize) break;
		}
		return collected;
	}
	// Newest-first route: page until the window is covered, then reverse
	for (let page = 0; page < 1000; page++) {
		const items = await fetchPage(context, stream, qs, pageSize, page * pageSize);
		collected.push(...items);
		const oldest = items.length > 0 ? timeOf(items[items.length - 1], stream.timeField) : 0;
		if (items.length < pageSize || oldest < since) break;
	}
	return collected.reverse();
}

/** New items of a stream since the cursor, oldest first, at most maxItems, each emitted once. */
async function pollStream(
	context: IPollFunctions,
	stream: Stream,
	filters: IDataObject,
	maxItems: number,
	staticData: IDataObject,
): Promise<IDataObject[] | null> {
	const base = stream.filters(filters);
	const accepted = (item: IDataObject) => !stream.accept || stream.accept(item, filters);

	if (context.getMode() === 'manual') {
		const latest = (
			await fetchPage(context, stream, { ...base, ...stream.descending }, 20, 0)
		).filter((item) => accepted(item) && !stream.pending?.(item));
		return latest.length > 0 ? [latest[0]] : null;
	}

	const cursor = staticData.cursor as number | undefined;
	const seen = (staticData.seen as Record<string, number> | undefined) ?? {};
	if (cursor === undefined) {
		// First poll after activation: what exists now is history, not news
		const latest = await fetchPage(context, stream, { ...base, ...stream.descending }, 1, 0);
		if (latest.length === 0) {
			// Nothing yet: everything that appears from now on is new
			staticData.cursor = 0;
			staticData.seen = {};
			return null;
		}
		const newest = timeOf(latest[0], stream.timeField);
		const recent = await readSince(context, stream, base, newest - SETTLE_WINDOW_MS);
		const marked: Record<string, number> = {};
		for (const item of recent) {
			if (!stream.pending?.(item)) marked[String(item.id)] = timeOf(item, stream.timeField);
		}
		staticData.cursor = newest;
		staticData.seen = marked;
		return null;
	}

	const fresh = (await readSince(context, stream, base, cursor - SETTLE_WINDOW_MS))
		.filter(
			(item) => seen[String(item.id)] === undefined && accepted(item) && !stream.pending?.(item),
		)
		.sort((a, b) => timeOf(a, stream.timeField) - timeOf(b, stream.timeField))
		.slice(0, maxItems);

	let newest = cursor;
	for (const item of fresh) {
		const time = timeOf(item, stream.timeField);
		seen[String(item.id)] = time;
		if (time > newest) newest = time;
	}
	// Forget IDs that fell out of the window, keeping the state small
	const horizon = newest - 2 * SETTLE_WINDOW_MS;
	const kept = Object.entries(seen)
		.filter(([, time]) => time >= horizon)
		.sort((a, b) => b[1] - a[1])
		.slice(0, MAX_SEEN);
	staticData.cursor = newest;
	staticData.seen = Object.fromEntries(kept);
	return fresh.length > 0 ? fresh : null;
}

/** Virtual key budgets that crossed the threshold since the last poll, once per crossing. */
async function pollBudgets(
	context: IPollFunctions,
	threshold: number,
	filters: IDataObject,
	staticData: IDataObject,
): Promise<IDataObject[] | null> {
	const qs: IDataObject = {};
	if (typeof filters.team_id === 'string' && filters.team_id !== '') qs.team_id = filters.team_id;
	if (typeof filters.customer_id === 'string' && filters.customer_id !== '')
		qs.customer_id = filters.customer_id;
	const keys = await bifrostApiRequestAllItems.call(
		context,
		'bifrostManagementApi',
		'/api/governance/virtual-keys',
		'virtual_keys',
		qs,
	);
	const crossings: IDataObject[] = [];
	const previous = (staticData.crossed as IDataObject | undefined) ?? {};
	const crossed: IDataObject = {};
	for (const key of keys) {
		for (const budget of (key.budgets as IDataObject[] | null | undefined) ?? []) {
			const overrideActive =
				budget.override_amount !== undefined &&
				budget.override_amount !== null &&
				(budget.override_mode === 'forever' || Number(budget.override_cycles_remaining ?? 0) > 0);
			const override = overrideActive ? Number(budget.override_amount) : 0;
			const limit = Number(budget.max_limit ?? 0) + override;
			if (!(limit > 0)) continue;
			const usage = Number(budget.current_usage ?? 0);
			const percent = (usage / limit) * 100;
			if (percent < threshold) continue;
			const budgetId = String(budget.id);
			// The marker changes when the budget resets, so the next crossing fires again
			const marker = String(budget.last_reset ?? '');
			crossed[budgetId] = marker;
			if (previous[budgetId] === marker && context.getMode() !== 'manual') continue;
			crossings.push({
				virtual_key_id: key.id,
				virtual_key_name: key.name,
				team_id: key.team_id,
				customer_id: key.customer_id,
				budget_id: budget.id,
				max_limit: budget.max_limit,
				override_amount: overrideActive ? budget.override_amount : undefined,
				effective_limit: limit,
				current_usage: usage,
				percent_used: Math.round(percent * 100) / 100,
				threshold,
				reset_duration: budget.reset_duration,
				last_reset: budget.last_reset,
			});
		}
	}
	if (context.getMode() !== 'manual') {
		const firstRun = staticData.crossed === undefined;
		staticData.crossed = crossed;
		// Budgets already over the threshold at activation do not fire
		if (firstRun) return null;
	}
	return crossings.length > 0 ? crossings : null;
}

export class BifrostPollingTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bifrost Polling Trigger',
		name: 'bifrostPollingTrigger',
		icon: {
			light: 'file:../../icons/bifrost-symbol.svg',
			dark: 'file:../../icons/bifrost-symbol.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description:
			'Starts the workflow on new Bifrost logs, MCP tool calls, audit events, failed webhook deliveries or budget thresholds',
		defaults: {
			name: 'Bifrost Polling Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'bifrostManagementApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Budget Threshold Reached',
						value: 'budgetThreshold',
						description: 'A virtual key budget passes a usage percentage, once per budget period',
					},
					{
						name: 'New Audit Event (Enterprise)',
						value: 'newAuditEvent',
						description: 'A new entry in the Bifrost Enterprise audit log',
					},
					{
						name: 'New Log Entry',
						value: 'newLog',
						description: 'A new inference request in the Bifrost logs',
					},
					{
						name: 'New MCP Tool Call',
						value: 'newMcpToolCall',
						description: 'A new MCP tool execution in the Bifrost logs',
					},
					{
						name: 'Webhook Delivery Failed',
						value: 'webhookDeliveryFailed',
						description: 'A webhook delivery attempt that did not succeed',
					},
				],
				default: 'newLog',
			},
			{
				displayName: 'Threshold (%)',
				name: 'threshold',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 1000 },
				default: 80,
				description:
					'Percentage of the effective budget limit (limit plus any override) that fires the trigger',
				displayOptions: { show: { event: ['budgetThreshold'] } },
			},
			{
				displayName: 'Filters',
				name: 'logFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['newLog'] } },
				options: [
					{
						displayName: 'Customer IDs',
						name: 'customer_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Metadata',
						name: 'metadata',
						type: 'fixedCollection',
						typeOptions: { multipleValues: true },
						default: {},
						placeholder: 'Add Metadata Filter',
						description:
							'Log metadata to match, for example workflow = the workflow name set by the n8n Bifrost nodes; every filter must match',
						options: [
							{
								displayName: 'Filter',
								name: 'filter',
								values: [
									{
										displayName: 'Key',
										name: 'key',
										type: 'string',
										default: '',
										placeholder: 'workflow',
									},
									{ displayName: 'Value', name: 'value', type: 'string', default: '' },
								],
							},
						],
					},
					{
						displayName: 'Minimum Cost',
						name: 'min_cost',
						type: 'number',
						typeOptions: { numberPrecision: 4 },
						default: 0,
						description: 'Minimum request cost in dollars',
					},
					{ displayName: 'Minimum Latency (Ms)', name: 'min_latency', type: 'number', default: 0 },
					{
						displayName: 'Models',
						name: 'models',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Providers',
						name: 'providers',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'string',
						default: '',
						placeholder: 'error',
						hint: 'Comma-separated list, for example success or error',
					},
					{
						displayName: 'Team IDs',
						name: 'team_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Virtual Key IDs',
						name: 'virtual_key_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'mcpFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['newMcpToolCall'] } },
				options: [
					{ displayName: 'Minimum Latency (Ms)', name: 'min_latency', type: 'number', default: 0 },
					{
						displayName: 'Server Labels',
						name: 'server_labels',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'string',
						default: '',
						placeholder: 'error',
						hint: 'Comma-separated list: processing, success, error, cancelled',
					},
					{
						displayName: 'Tool Names',
						name: 'tool_names',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Virtual Key IDs',
						name: 'virtual_key_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'auditFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['newAuditEvent'] } },
				options: [
					{
						displayName: 'Action',
						name: 'action',
						type: 'string',
						default: '',
						placeholder: 'update',
					},
					{
						displayName: 'Event Name',
						name: 'event_name',
						type: 'string',
						default: '',
						placeholder: 'virtual_key.updated',
					},
					{
						displayName: 'Outcome',
						name: 'outcome',
						type: 'string',
						default: '',
						placeholder: 'failure',
					},
					{
						displayName: 'Severity',
						name: 'severity',
						type: 'string',
						default: '',
						placeholder: 'high',
					},
					{
						displayName: 'Target Type',
						name: 'target_type',
						type: 'string',
						default: '',
						placeholder: 'virtual_key',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'deliveryFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['webhookDeliveryFailed'] } },
				options: [
					{
						displayName: 'Endpoint IDs',
						name: 'endpoint_ids',
						type: 'string',
						default: '',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Events',
						name: 'events',
						type: 'string',
						default: '',
						placeholder: 'async_job.failed',
						hint: 'Comma-separated list',
					},
					{
						displayName: 'Outcomes',
						name: 'outcomes',
						type: 'string',
						default: 'retryable_failure,permanent_failure,exhausted',
						hint: 'Comma-separated list of delivered, retryable_failure, permanent_failure, exhausted',
					},
				],
			},
			{
				displayName: 'Filters',
				name: 'budgetFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { event: ['budgetThreshold'] } },
				options: [
					{ displayName: 'Customer ID', name: 'customer_id', type: 'string', default: '' },
					{ displayName: 'Team ID', name: 'team_id', type: 'string', default: '' },
				],
			},
			{
				displayName: 'Max Items per Poll',
				name: 'maxItems',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 100,
				description:
					'Upper bound of items emitted by one poll; the rest are emitted by the next polls',
				displayOptions: { hide: { event: ['budgetThreshold'] } },
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as EventName;
		const staticData = this.getWorkflowStaticData('node');
		// Changing the event or its filters restarts the cursor
		const stateKey = JSON.stringify([
			event,
			this.getNodeParameter('logFilters', {}),
			this.getNodeParameter('mcpFilters', {}),
			this.getNodeParameter('auditFilters', {}),
			this.getNodeParameter('deliveryFilters', {}),
			this.getNodeParameter('budgetFilters', {}),
			event === 'budgetThreshold' ? this.getNodeParameter('threshold', 80) : null,
		]);
		if (staticData.stateKey !== stateKey) {
			for (const key of Object.keys(staticData)) delete staticData[key];
			staticData.stateKey = stateKey;
		}

		let items: IDataObject[] | null;
		if (event === 'budgetThreshold') {
			items = await pollBudgets(
				this,
				this.getNodeParameter('threshold', 80) as number,
				this.getNodeParameter('budgetFilters', {}) as IDataObject,
				staticData,
			);
		} else {
			const filterParameter = {
				newLog: 'logFilters',
				newMcpToolCall: 'mcpFilters',
				newAuditEvent: 'auditFilters',
				webhookDeliveryFailed: 'deliveryFilters',
			}[event];
			items = await pollStream(
				this,
				STREAMS[event],
				this.getNodeParameter(filterParameter, {}) as IDataObject,
				this.getNodeParameter('maxItems', 100) as number,
				staticData,
			);
		}
		if (!items || items.length === 0) return null;
		return [this.helpers.returnJsonArray(items)];
	}
}
