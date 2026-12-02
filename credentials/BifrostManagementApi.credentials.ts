import type {
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	Icon,
	INodeProperties,
} from 'n8n-workflow';

export class BifrostManagementApi implements ICredentialType {
	name = 'bifrostManagementApi';

	displayName = 'Bifrost Management API';

	documentationUrl = 'https://github.com/BenNotix/n8n-nodes-bifrost?tab=readme-ov-file#credentials';

	icon: Icon = {
		light: 'file:../icons/bifrost-symbol.svg',
		dark: 'file:../icons/bifrost-symbol.dark.svg',
	};

	properties: INodeProperties[] = [
		{
			displayName:
				'Administration credential for the /api management routes. A virtual key (sk-bf-...) is not accepted there: use the admin username and password, or a management API key on Bifrost Enterprise.',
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
			displayName: 'Authentication',
			name: 'authType',
			type: 'options',
			options: [
				{
					name: 'Admin Username and Password',
					value: 'basic',
					description: 'Dashboard admin account, sent as HTTP Basic authentication',
				},
				{
					name: 'Management API Key (Enterprise)',
					value: 'apiKey',
					description: 'Bifrost Enterprise management API key, sent as a Bearer token',
				},
				{
					name: 'None',
					value: 'none',
					description:
						'For a gateway that leaves its management API open. An OSS gateway with dashboard auth disabled refuses it while its setup lock is on.',
				},
				{
					name: 'Setup Token (OSS, Before Admin Setup)',
					value: 'setupToken',
					description:
						'OSS gateway with dashboard auth disabled and a setup token configured, sent as X-Bifrost-Setup-Token',
				},
			],
			default: 'basic',
		},
		{
			displayName: 'Username',
			name: 'username',
			type: 'string',
			default: '',
			displayOptions: { show: { authType: ['basic'] } },
		},
		{
			displayName: 'Password',
			name: 'password',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			displayOptions: { show: { authType: ['basic'] } },
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			displayOptions: { show: { authType: ['apiKey'] } },
			description:
				'Management API key. Its scopes must cover every operation you call, otherwise Bifrost answers 403.',
		},
		{
			displayName: 'Setup Token',
			name: 'setupToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			displayOptions: { show: { authType: ['setupToken'] } },
			description: 'Value of setup_token in config.json or of the BIFROST_SETUP_TOKEN variable',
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
			description: 'Whether to connect even if SSL certificate validation fails',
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
		if (credentials.authType === 'basic') {
			const token = Buffer.from(
				`${(credentials.username as string) ?? ''}:${(credentials.password as string) ?? ''}`,
			).toString('base64');
			headers.Authorization = `Basic ${token}`;
		} else if (credentials.authType === 'setupToken') {
			headers['X-Bifrost-Setup-Token'] = ((credentials.setupToken as string) ?? '').trim();
		} else if (credentials.authType === 'apiKey') {
			headers.Authorization = `Bearer ${((credentials.apiKey as string) ?? '').trim()}`;
		}
		requestOptions.headers = { ...headers, ...(requestOptions.headers ?? {}) };
		return requestOptions;
	}

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{ (/^https?:\\/\\//i.test($credentials.baseUrl.trim()) ? $credentials.baseUrl.trim() : "https://" + $credentials.baseUrl.trim()).replace(/\\/+$/, "") }}',
			url: '/api/session/me',
			skipSslCertificateValidation: '={{$credentials.ignoreSslIssues}}' as unknown as boolean,
		},
	};
}
