// Apps Script can't import modules, so the backend gets a copy of the scoring rules (for result emails)
// wrapped in ScoreRules_. Run `npm run sync-score` after changing scorekeeper/src/score.js; a test checks it.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SOURCE = new URL('./src/score.js', import.meta.url);
const TARGET = new URL('../apps-script/ScoreRules.gs', import.meta.url);
const EXPORTS = ['FORMATS', 'BALLS', 'scoreMatch', 'setColumns', 'scoreLine'];

export function scoreRulesGs(source) {
	const body = source.replace(/\r\n/g, '\n').trim().replace(/^export /gm, '').split('\n').map((line) => (line ? `\t${line}` : line)).join('\n');
	return [
		'// Generated from scorekeeper/src/score.js by `npm run sync-score`. Don\'t edit by hand.',
		'const ScoreRules_ = (() => {',
		body,
		'',
		`\treturn { ${EXPORTS.join(', ')} };`,
		'})();',
		'',
	].join('\n');
}

export function readScoreRules() {
	return { generated: scoreRulesGs(readFileSync(SOURCE, 'utf8')), current: readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n') };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	writeFileSync(TARGET, scoreRulesGs(readFileSync(SOURCE, 'utf8')));
	console.log('Updated apps-script/ScoreRules.gs.');
}
