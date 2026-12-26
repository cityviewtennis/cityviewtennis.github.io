export async function requestBackend(user, action, data = {}) {
	const configuredUrl = import.meta.env.VITE_APPS_SCRIPT_URL;
	if (!configuredUrl) throw new Error('Set VITE_APPS_SCRIPT_URL in work-log/.env.local.');
	const endpoint = new URL(configuredUrl);
	if (endpoint.origin !== 'https://script.google.com'
		|| !/^\/macros\/s\/[^/]+\/exec$/.test(endpoint.pathname)
		|| endpoint.search || endpoint.hash) {
		throw new Error('Set VITE_APPS_SCRIPT_URL to your Apps Script /exec URL.');
	}

	const idToken = await user.getIdToken();
	const response = await fetch(endpoint.href, {
		method: 'POST',
		headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
		body: JSON.stringify({ ...data, action, idToken }),
	});
	if (!response.ok) throw new Error(`Connection failed (HTTP ${response.status}).`);
	const result = await response.json();
	if (result?.ok !== true) throw new Error(result?.error || 'Request failed.');
	if (result.action !== action) throw new Error('Deploy the latest Code.gs as a new version.');
	return result;
}
