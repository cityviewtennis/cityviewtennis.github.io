export async function requestBackend(user, action, data = {}) {
	const configuredUrl = import.meta.env.VITE_APPS_SCRIPT_URL;
	if (!configuredUrl) throw new Error('Set VITE_APPS_SCRIPT_URL in apps/.env.local.');
	const endpoint = new URL(configuredUrl);
	if (endpoint.origin !== 'https://script.google.com'
		|| !/^\/macros\/s\/[^/]+\/exec$/.test(endpoint.pathname)
		|| endpoint.search || endpoint.hash) {
		throw new Error('Set VITE_APPS_SCRIPT_URL to your Apps Script /exec URL.');
	}

	const started = performance.now();
	const idToken = await user.getIdToken();
	const body = JSON.stringify({ ...data, action, idToken });
	const response = await fetch(endpoint.href, {
		method: 'POST',
		headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
		body,
	});
	if (!response.ok) throw new Error(`Connection failed (HTTP ${response.status}).`);
	const result = await response.json();
	// Total time in the browser vs. the server's own steps; the gap is Apps Script start-up and network.
	console.info(`${action}: ${Math.round(performance.now() - started)} ms in the browser, `
		+ `${Math.round(body.length / 1024)} KB sent${result?.timings ? `; server: ${result.timings}` : ''}`);
	if (result?.ok !== true) throw new Error(result?.error || 'Request failed.');
	if (result.action !== action) throw new Error('Deploy the latest Apps Script version.');
	return result;
}
