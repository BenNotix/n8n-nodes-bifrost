import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IPollFunctions,
	ISupplyDataFunctions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { jsonParse, NodeApiError, NodeOperationError } from 'n8n-workflow';

export type BifrostCredentialType = 'bifrostApi' | 'bifrostManagementApi';

export type BifrostContext =
	| IExecuteFunctions
	| ILoadOptionsFunctions
	| ISupplyDataFunctions
	| IHookFunctions
	| IWebhookFunctions
	| IPollFunctions;

export const ENTERPRISE_ONLY_MESSAGE = 'This operation requires Bifrost Enterprise';

/**
 * Headers added to every inference request of one node run (workflow and
 * execution tags), keyed by the node's execution context.
 */
const requestTags = new WeakMap<object, Record<string, string>>();

export function setRequestTags(context: object, tags: Record<string, string> | undefined): void {
	if (tags && Object.keys(tags).length > 0) requestTags.set(context, tags);
	else requestTags.delete(context);
}

/**
 * Workflow and execution tags for Bifrost: the workflow as dimensions
 * (x-bf-dim-*: logs, traces, and metrics labels when configured), the
 * execution as a log label only (x-bf-lh-*), since one value per run would
 * flood metrics.
 */
export function executionTagHeaders(context: {
	getWorkflow(): { id?: string | number; name?: string };
	getExecutionId(): string | undefined;
}): Record<string, string> {
	const headers: Record<string, string> = {};
	const workflow = context.getWorkflow();
	if (workflow.name) headers['x-bf-dim-workflow'] = headerValue(workflow.name);
	if (workflow.id !== undefined && workflow.id !== '') {
		headers['x-bf-dim-workflow-id'] = headerValue(String(workflow.id));
	}
	const executionId = context.getExecutionId();
	if (executionId) headers['x-bf-lh-execution'] = headerValue(String(executionId));
	return headers;
}

export interface BifrostRequestOptions {
	body?: IDataObject | IDataObject[] | Buffer | string;
	qs?: IDataObject;
	headers?: Record<string, string>;
	/** Response encoding: 'arraybuffer' for binary downloads, 'text' for plain text. */
	encoding?: 'arraybuffer' | 'text';
	returnFullResponse?: boolean;
	/** Marks an operation documented as Bifrost Enterprise only, for the 403/404 hint. */
	enterprise?: boolean;
	timeout?: number;
}

/** Adds https:// when no scheme is given and removes trailing slashes. */
export function normalizeBaseUrl(raw: string | undefined): string {
	let baseUrl = (raw ?? '').trim().replace(/\/+$/, '');
	if (baseUrl === '') {
		baseUrl = 'http://localhost:8080';
	}
	if (!/^https?:\/\//i.test(baseUrl)) {
		baseUrl = `https://${baseUrl}`;
	}
	return baseUrl;
}

export async function getBaseUrl(
	this: BifrostContext,
	credentialType: BifrostCredentialType,
): Promise<string> {
	const credentials = await this.getCredentials(credentialType);
	return normalizeBaseUrl(credentials.baseUrl as string);
}

interface BifrostErrorDetails {
	statusCode?: number;
	message?: string;
	type?: string;
	code?: string;
}

/**
 * Extracts the Bifrost error payload ({"error":{"message","type","code"},"status_code"})
 * from whatever shape the HTTP helper threw.
 */
export function bifrostErrorDetails(error: unknown): BifrostErrorDetails {
	const err = error as IDataObject;
	const response = (err.response ?? (err.cause as IDataObject | undefined)?.response) as
		IDataObject | undefined;
	let body = (response?.body ?? response?.data ?? err.body ?? err.error) as
		IDataObject | string | Buffer | undefined;
	if (Buffer.isBuffer(body)) {
		body = body.toString('utf8');
	}
	if (typeof body === 'string') {
		try {
			body = jsonParse<IDataObject>(body);
		} catch {
			body = { message: body };
		}
	}
	const statusCode = (response?.statusCode ??
		response?.status ??
		err.httpCode ??
		err.statusCode ??
		(body as IDataObject | undefined)?.status_code) as number | string | undefined;
	const inner = (body as IDataObject | undefined)?.error;
	const innerObject =
		typeof inner === 'object' && inner !== null ? (inner as IDataObject) : undefined;
	const message = (innerObject?.message ??
		(typeof inner === 'string' ? inner : undefined) ??
		(body as IDataObject | undefined)?.message) as string | undefined;
	return {
		statusCode: statusCode !== undefined ? Number(statusCode) : undefined,
		message,
		type: innerObject?.type as string | undefined,
		code: innerObject?.code as string | undefined,
	};
}

function errorHint(
	details: BifrostErrorDetails,
	credentialType: BifrostCredentialType,
	enterprise: boolean,
): string | undefined {
	if (enterprise && (details.statusCode === 404 || details.statusCode === 403)) {
		return `${ENTERPRISE_ONLY_MESSAGE}. On an Enterprise gateway a 403 means the credential lacks the required RBAC permission.`;
	}
	switch (details.statusCode) {
		case 401:
			return credentialType === 'bifrostApi'
				? 'Check the virtual key in the Bifrost API credential'
				: 'Check the Bifrost Management API credential. Virtual keys are not accepted on /api routes.';
		case 403:
			return 'The credential is not allowed to perform this operation';
		case 429:
			return 'Rate limit or budget exceeded for this virtual key';
		default:
			if (details.statusCode !== undefined && details.statusCode >= 500) {
				return 'Bifrost or the upstream provider returned a server error';
			}
			return undefined;
	}
}

/**
 * Authenticated request against a Bifrost gateway. JSON in and out by default;
 * a Buffer body is sent as is (multipart uploads set their own Content-Type).
 */
export async function bifrostApiRequest(
	this: BifrostContext,
	credentialType: BifrostCredentialType,
	method: IHttpRequestMethods,
	endpoint: string,
	options: BifrostRequestOptions = {},
): Promise<IDataObject> {
	const credentials = await this.getCredentials(credentialType);
	const baseUrl = normalizeBaseUrl(credentials.baseUrl as string);
	const isRawBody = Buffer.isBuffer(options.body) || typeof options.body === 'string';

	let url = `${baseUrl}${endpoint}`;
	if (/^https?:\/\//i.test(endpoint)) {
		// Absolute URLs only within the gateway: the credential (virtual key, admin
		// password, custom headers) must never be sent to another host.
		if (new URL(endpoint).origin !== new URL(baseUrl).origin) {
			throw new NodeOperationError(
				this.getNode(),
				`Refusing to send the Bifrost credential to ${new URL(endpoint).origin}: use a path on the gateway, such as /v1/models`,
			);
		}
		url = endpoint;
	}

	const request: IHttpRequestOptions = {
		method,
		url,
		headers: {
			...(credentialType === 'bifrostApi' ? (requestTags.get(this) ?? {}) : {}),
			...(options.headers ?? {}),
		},
		json: options.encoding === undefined && !isRawBody,
		skipSslCertificateValidation: credentials.ignoreSslIssues === true,
		arrayFormat: 'repeat',
	};
	if (options.body !== undefined) {
		request.body = options.body;
	}
	if (options.qs !== undefined && Object.keys(options.qs).length > 0) {
		request.qs = options.qs;
	}
	if (options.encoding !== undefined) {
		request.encoding = options.encoding;
	}
	if (options.returnFullResponse === true) {
		request.returnFullResponse = true;
	}
	if (options.timeout !== undefined) {
		request.timeout = options.timeout;
	}

	try {
		const response = await this.helpers.httpRequestWithAuthentication.call(
			this,
			credentialType,
			request,
		);
		if (options.encoding === undefined && typeof response === 'string') {
			if (response === '') {
				return {};
			}
			try {
				return jsonParse<IDataObject>(response);
			} catch {
				return { data: response };
			}
		}
		if (response === undefined || response === null || response === '') {
			return {};
		}
		return response as IDataObject;
	} catch (error) {
		// n8n's request helper already throws a NodeApiError, and wrapping one in a
		// new NodeApiError hands back the original unchanged: the Bifrost message and
		// the hint have to be written onto it.
		const wrapped = error instanceof NodeApiError ? error : undefined;
		const source = wrapped
			? (wrapped.cause ??
				(wrapped as unknown as { errorResponse?: unknown }).errorResponse ??
				wrapped)
			: error;
		const details = bifrostErrorDetails(source);
		if (details.statusCode === undefined && wrapped?.httpCode) {
			details.statusCode = Number(wrapped.httpCode);
		}
		const enterprise = options.enterprise === true;
		const isEnterpriseMiss =
			enterprise && (details.statusCode === 404 || details.statusCode === 403);
		const message = isEnterpriseMiss
			? `${ENTERPRISE_ONLY_MESSAGE}${details.message ? ` (${details.message})` : ''}`
			: details.message;
		const description = errorHint(details, credentialType, enterprise);
		const httpCode = details.statusCode !== undefined ? String(details.statusCode) : undefined;
		if (wrapped) {
			if (message) wrapped.message = message;
			if (description) wrapped.description = description;
			if (httpCode) wrapped.httpCode = httpCode;
			const apiError = wrapped;
			throw apiError;
		}
		throw new NodeApiError(this.getNode(), error as JsonObject, { message, description, httpCode });
	}
}

/** Reads the total count of a limit/offset page, wherever the endpoint puts it. */
function totalCountOf(page: IDataObject): number | undefined {
	const pagination = page.pagination as IDataObject | undefined;
	const total = page.total_count ?? pagination?.total_count ?? page.total;
	return typeof total === 'number' ? total : undefined;
}

/**
 * Fetches every page of a limit/offset list endpoint and returns the items
 * found under `itemsKey`. Stops at `maxItems` when given.
 */
export async function bifrostApiRequestAllItems(
	this: BifrostContext,
	credentialType: BifrostCredentialType,
	endpoint: string,
	itemsKey: string,
	qs: IDataObject = {},
	maxItems?: number,
	options: Omit<BifrostRequestOptions, 'qs'> = {},
): Promise<IDataObject[]> {
	const pageSize = 100;
	const items: IDataObject[] = [];
	let offset = typeof qs.offset === 'number' ? qs.offset : 0;
	for (;;) {
		const limit = maxItems !== undefined ? Math.min(pageSize, maxItems - items.length) : pageSize;
		const page = await bifrostApiRequest.call(this, credentialType, 'GET', endpoint, {
			...options,
			qs: { ...qs, limit, offset },
		});
		const pageItems = (page[itemsKey] as IDataObject[] | undefined) ?? [];
		items.push(...pageItems);
		offset += pageItems.length;
		const total = totalCountOf(page);
		if (
			pageItems.length === 0 ||
			pageItems.length < limit ||
			(total !== undefined && offset >= total) ||
			(maxItems !== undefined && items.length >= maxItems)
		) {
			break;
		}
	}
	return maxItems !== undefined ? items.slice(0, maxItems) : items;
}

/** Parses a JSON node parameter that may already be an object. Empty values give undefined. */
export function parseJsonParameter(
	this: IExecuteFunctions | ISupplyDataFunctions | ILoadOptionsFunctions,
	value: unknown,
	fieldName: string,
	itemIndex = 0,
): unknown {
	if (value === undefined || value === null) {
		return undefined;
	}
	if (typeof value !== 'string') {
		return value;
	}
	if (value.trim() === '') {
		return undefined;
	}
	try {
		return jsonParse(value);
	} catch {
		throw new NodeOperationError(this.getNode(), `${fieldName} is not valid JSON`, {
			itemIndex,
		});
	}
}

/** Splits a comma-separated list, trimming blanks away. */
export function splitList(value: unknown): string[] {
	if (Array.isArray(value)) {
		return value.map((entry) => String(entry).trim()).filter(Boolean);
	}
	if (typeof value !== 'string') {
		return [];
	}
	return value
		.split(',')
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/** Deep merge of plain objects; arrays and scalars from `patch` replace those in `base`. */
export function deepMerge(base: IDataObject, patch: IDataObject): IDataObject {
	const result: IDataObject = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		const current = result[key];
		if (
			value !== null &&
			typeof value === 'object' &&
			!Array.isArray(value) &&
			current !== null &&
			typeof current === 'object' &&
			!Array.isArray(current)
		) {
			result[key] = deepMerge(current as IDataObject, value as IDataObject);
		} else {
			result[key] = value;
		}
	}
	return result;
}

// ---------------------------------------------------------------------------
// Bifrost request options sent as x-bf-* headers
// ---------------------------------------------------------------------------

export interface KeyValuePair {
	key?: string;
	value?: string;
}

export interface BifrostRequestHeaderOptions {
	cacheKey?: string;
	cacheTtl?: string;
	cacheThreshold?: number;
	cacheType?: string;
	cacheNoStore?: boolean;
	sessionId?: string;
	sessionTtl?: string;
	sessionAffinity?: string;
	logTags?: { tag?: KeyValuePair[] };
	dimensions?: { dimension?: KeyValuePair[] };
	projectId?: string;
	projectName?: string;
	promptId?: string;
	promptVersion?: string;
	mcpIncludeClients?: string;
	mcpIncludeTools?: string;
	disableContentLogging?: boolean;
}

/** Header-safe label name: lowercase letters, digits, dashes and underscores. */
function headerLabel(name: string): string {
	return name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

/** Header values must stay within Latin-1: anything else is percent-encoded. */
export function headerValue(value: string): string {
	return /^[\x20-\x7e]*$/.test(value) ? value : encodeURIComponent(value);
}

export function buildBifrostHeaders(options: BifrostRequestHeaderOptions): Record<string, string> {
	const headers: Record<string, string> = {};
	const set = (name: string, value: string | number | undefined) => {
		if (value === undefined) return;
		const text = String(value).trim();
		if (text !== '') headers[name] = headerValue(text);
	};

	set('x-bf-cache-key', options.cacheKey);
	set('x-bf-cache-ttl', options.cacheTtl);
	if (options.cacheThreshold !== undefined && options.cacheThreshold !== null) {
		set('x-bf-cache-threshold', options.cacheThreshold);
	}
	if (options.cacheType !== undefined && options.cacheType !== 'default') {
		set('x-bf-cache-type', options.cacheType);
	}
	if (options.cacheNoStore === true) {
		headers['x-bf-cache-no-store'] = 'true';
	}
	set('x-bf-session-id', options.sessionId);
	set('x-bf-session-ttl', options.sessionTtl);
	if (options.sessionAffinity !== undefined && options.sessionAffinity !== 'default') {
		set('x-bf-session-affinity', options.sessionAffinity);
	}
	for (const tag of options.logTags?.tag ?? []) {
		const label = headerLabel(tag.key ?? '');
		if (label !== '') set(`x-bf-lh-${label}`, tag.value);
	}
	for (const dimension of options.dimensions?.dimension ?? []) {
		const label = headerLabel(dimension.key ?? '');
		if (label !== '') set(`x-bf-dim-${label}`, dimension.value);
	}
	set('x-bf-project-id', options.projectId);
	set('x-bf-project-name', options.projectName);
	set('x-bf-prompt-id', options.promptId);
	set('x-bf-prompt-version', options.promptVersion);
	const clients = splitList(options.mcpIncludeClients);
	if (clients.length > 0) headers['x-bf-mcp-include-clients'] = clients.join(',');
	const tools = splitList(options.mcpIncludeTools);
	if (tools.length > 0) headers['x-bf-mcp-include-tools'] = tools.join(',');
	if (options.disableContentLogging !== undefined) {
		headers['x-bf-disable-content-logging'] = options.disableContentLogging ? 'true' : 'false';
	}
	return headers;
}

// ---------------------------------------------------------------------------
// multipart/form-data
// ---------------------------------------------------------------------------

export type MultipartField =
	| { field: string; value: string }
	| { field: string; filename: string; contentType: string; data: Buffer };

/** Builds a multipart/form-data body without any runtime dependency. */
export function buildMultipart(fields: MultipartField[]): { body: Buffer; contentType: string } {
	const boundary = `----n8nBifrost${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
	const chunks: Buffer[] = [];
	const quote = (text: string) => text.replace(/"/g, '%22').replace(/\r|\n/g, ' ');
	for (const field of fields) {
		chunks.push(Buffer.from(`--${boundary}\r\n`));
		if ('data' in field) {
			chunks.push(
				Buffer.from(
					`Content-Disposition: form-data; name="${quote(field.field)}"; filename="${quote(field.filename)}"\r\n` +
						`Content-Type: ${field.contentType}\r\n\r\n`,
				),
			);
			chunks.push(field.data);
		} else {
			chunks.push(
				Buffer.from(`Content-Disposition: form-data; name="${quote(field.field)}"\r\n\r\n`),
			);
			chunks.push(Buffer.from(field.value));
		}
		chunks.push(Buffer.from('\r\n'));
	}
	chunks.push(Buffer.from(`--${boundary}--\r\n`));
	return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

/** Encodes a path segment but keeps ':' (Bifrost IDs use the id:provider form). */
export function encodePathSegment(value: string): string {
	return encodeURIComponent(value.trim()).replace(/%3A/gi, ':');
}
