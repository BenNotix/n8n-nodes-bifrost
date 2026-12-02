import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class BifrostApi implements ICredentialType {
	name = 'bifrostApi';

	displayName = 'Bifrost API';

	documentationUrl = 'https://github.com/BenNotix/n8n-nodes-bifrost?tab=readme-ov-file#credentials';

	icon: Icon = {
		light: 'file:../icons/bifrost-symbol.svg',
		dark: 'file:../icons/bifrost-symbol.dark.svg',
	};

	properties: INodeProperties[] = [
		{
			displayName:
				'Inference credential: it only calls the /v1 inference routes. Use a Bifrost Management API credential for the administration node and the triggers.',
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			required: true,
			default: 'http://localhost:8080',
			placeholder: 'https://bifrost.example.com',
			description:
				'Address of the Bifrost gateway, including a base path if Bifrost is served under one. The scheme defaults to https and a trailing slash is ignored.',
		},
		{
			displayName: 'Virtual Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			placeholder: 'sk-bf-...',
			description:
				'Bifrost virtual key, sent as a Bearer token. Optional when the gateway does not enforce authentication on inference, but needed for budgets, rate limits and per-key routing.',
		},
		{
			displayName: 'Custom Headers',
			name: 'customHeaders',
			type: 'fixedCollection',
			typeOptions: { multipleValues: true },
			default: {},
			placeholder: 'Add Header',
			description:
				'Extra HTTP headers sent with every request, for example the CF-Access-Client-Id and CF-Access-Client-Secret headers when Bifrost sits behind Cloudflare Access',
			options: [
				{
					displayName: 'Header',
					name: 'header',
					values: [
						{
							displayName: 'Name',
							name: 'name',
							type: 'string',
							default: '',
							placeholder: 'CF-Access-Client-Id',
						},
						{
							displayName: 'Value',
							name: 'value',
							type: 'string',
							typeOptions: { password: true },
							default: '',
						},
					],
				},
			],
		},
		{
			displayName: 'Ignore SSL Issues (Insecure)',
			name: 'ignoreSslIssues',
			type: 'boolean',
			default: false,
			description:
				'Whether to connect even if SSL certificate validation fails. Not applied to the Bifrost Chat Model, which uses its own HTTP client.',
		},
	];

	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		const headers: Record<string, string> = {};
		const custom = (
			credentials.customHeaders as { header?: Array<{ name?: string; value?: string }> }
		)?.header;
		for (const header of custom ?? []) {
			if (header.name) {
				headers[header.name] = header.value ?? '';
			}
		}
		const virtualKey = ((credentials.apiKey as string) ?? '').trim();
		if (virtualKey !== '') {
			headers.Authorization = `Bearer ${virtualKey}`;
		}
		requestOptions.headers = { ...headers, ...(requestOptions.headers ?? {}) };
		return requestOptions;
	}

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{ (/^https?:\\/\\//i.test($credentials.baseUrl.trim()) ? $credentials.baseUrl.trim() : "https://" + $credentials.baseUrl.trim()).replace(/\\/+$/, "") }}',
			url: '/v1/models',
			skipSslCertificateValidation: '={{$credentials.ignoreSslIssues}}' as unknown as boolean,
		},
	};
}
