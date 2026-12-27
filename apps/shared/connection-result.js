export function assertConnectionResult(result) {
	if (result?.ok !== true) throw new Error(result?.error || 'Connection check failed.');
	if (result.action !== 'checkConnection' || result.verified !== true) {
		throw new Error('The backend returned an unexpected response. Deploy the latest Apps Script version.');
	}
}
