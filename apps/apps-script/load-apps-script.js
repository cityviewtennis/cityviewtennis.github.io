import { readdirSync, readFileSync } from 'node:fs';
import { runInContext } from 'node:vm';

const directory = new URL('./', import.meta.url);

// Apps Script runs every .gs file in one shared global scope, in name order.
export function loadAppsScript(context) {
	const files = readdirSync(directory).filter((name) => name.endsWith('.gs')).sort();
	for (const name of files) {
		runInContext(readFileSync(new URL(name, directory), 'utf8'), context, { filename: name });
	}
}
