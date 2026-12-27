import assert from 'node:assert/strict';
import test from 'node:test';
import { assertConnectionResult } from './connection-result.js';

test('rejects the original test endpoint response', () => {
	assert.throws(
		() => assertConnectionResult({ ok: true, message: 'Hello from Apps Script' }),
		/unexpected response/,
	);
});

test('accepts a verified connection response and reports server errors', () => {
	assert.doesNotThrow(() => assertConnectionResult({ ok: true, action: 'checkConnection', verified: true }));
	assert.throws(() => assertConnectionResult({ ok: false, error: 'The server is not configured.' }), /not configured/);
});
