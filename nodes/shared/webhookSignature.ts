import { createHmac, timingSafeEqual } from 'crypto';

export const DEFAULT_TOLERANCE_SECONDS = 300;

export type SignatureCheck =
	| { valid: true }
	| {
			valid: false;
			reason: 'missing-headers' | 'invalid-secret' | 'stale-timestamp' | 'bad-signature';
	  };

/** Decodes a Standard Webhooks secret: optional whsec_ prefix, then base64 (24 to 64 bytes). */
export function decodeWebhookSecret(secret: string): Buffer | undefined {
	const encoded = secret.trim().replace(/^whsec_/, '');
	if (encoded === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return undefined;
	const key = Buffer.from(encoded, 'base64');
	return key.length >= 24 && key.length <= 64 ? key : undefined;
}

/** Signature of one delivery: base64 HMAC-SHA256 over "{id}.{timestamp}.{body}". */
export function signWebhook(
	key: Buffer,
	webhookId: string,
	timestamp: string,
	body: Buffer | string,
): string {
	return createHmac('sha256', key)
		.update(`${webhookId}.${timestamp}.`)
		.update(body)
		.digest('base64');
}

/**
 * Verifies a Bifrost webhook delivery (Standard Webhooks). The signature header
 * is a space-separated list of "v1,<base64>" values; any match is accepted, which
 * covers secret rotation. Deliveries older or newer than the tolerance are refused.
 */
export function verifyWebhookSignature(
	secret: string,
	headers: { id?: string; timestamp?: string; signature?: string },
	body: Buffer | string,
	nowSeconds = Math.floor(Date.now() / 1000),
	toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
): SignatureCheck {
	const { id, timestamp, signature } = headers;
	if (!id || !timestamp || !signature) return { valid: false, reason: 'missing-headers' };
	const key = decodeWebhookSecret(secret);
	if (!key) return { valid: false, reason: 'invalid-secret' };
	const sentAt = Number(timestamp);
	if (!Number.isFinite(sentAt) || Math.abs(nowSeconds - sentAt) > toleranceSeconds) {
		return { valid: false, reason: 'stale-timestamp' };
	}
	const expected = Buffer.from(signWebhook(key, id, timestamp, body));
	for (const candidate of signature.split(' ')) {
		const [version, value] = candidate.split(',', 2);
		if (version !== 'v1' || !value) continue;
		const received = Buffer.from(value);
		if (received.length === expected.length && timingSafeEqual(received, expected))
			return { valid: true };
	}
	return { valid: false, reason: 'bad-signature' };
}
