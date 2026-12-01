/**
 * Smoke tests: run the built nodes from dist/ against an in-process mock of
 * the Bifrost gateway. Run with: npm run test:smoke (after npm run build).
 */
import { finish, startMockServer } from './lib/harness.mjs';
import { inferenceSmoke } from './smoke/inference.mjs';

const mock = await startMockServer();
try {
	await inferenceSmoke(mock);
} finally {
	await mock.close();
}
finish('smoke');
