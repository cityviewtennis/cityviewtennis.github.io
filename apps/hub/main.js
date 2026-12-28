import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../shared/firebase.js';
import { requestBackend } from '../shared/backend.js';
import { dashboardView } from './dashboard.js';

const signInPanel = document.querySelector('.sign-in-panel');
const panel = document.querySelector('#dashboard');
const title = document.querySelector('#dashboard-title');
const lead = document.querySelector('#dashboard-lead');
const empty = document.querySelector('#dashboard-empty');
const note = document.querySelector('#dashboard-note');
const tiles = {
	issues: document.querySelector('#stat-issues'),
	tasks: document.querySelector('#stat-tasks'),
	logs: document.querySelector('#stat-logs'),
};
let request = 0;

function reset(user) {
	const firstName = user.displayName?.trim().split(/\s+/)[0];
	title.textContent = firstName ? `Welcome back, ${firstName}` : 'Welcome back';
	lead.textContent = 'Checking what\u2019s waiting for you\u2026';
	empty.hidden = true;
	note.hidden = true;
	for (const tile of Object.values(tiles)) tile.hidden = true;
}

function show(view) {
	empty.hidden = !view.empty;
	if (view.failed) lead.textContent = 'We couldn\u2019t load your dashboard right now. Open an app below to continue.';
	else if (view.empty) lead.textContent = 'Nothing needs your attention right now.';
	else if (view.partial && !view.tiles.length) lead.textContent = 'Part of your dashboard couldn\u2019t be loaded right now. Open an app below to check.';
	else if (view.partial) lead.textContent = 'Here\u2019s what\u2019s waiting for you. Some counts couldn\u2019t be loaded right now.';
	else lead.textContent = 'Here\u2019s what\u2019s waiting for you. Tap a box to open it.';
	for (const { id, count, label, detail } of view.tiles) {
		const tile = tiles[id];
		tile.querySelector('.stat-count').textContent = String(count);
		const labelNode = tile.querySelector('.stat-label');
		labelNode.textContent = label;
		const small = document.createElement('small');
		small.textContent = detail;
		labelNode.append(small);
		tile.hidden = false;
	}
	note.textContent = view.note;
	note.hidden = !view.note;
}

onAuthStateChanged(auth, async (user) => {
	const current = ++request;
	signInPanel.hidden = Boolean(user);
	panel.hidden = !user;
	if (!user) return;
	reset(user);
	try {
		const result = await requestBackend(user, 'dashboard');
		if (current === request) show(dashboardView(result));
	} catch (error) {
		console.error(error);
		if (current === request) show({ tiles: [], empty: false, failed: true, note: '' });
	}
});
