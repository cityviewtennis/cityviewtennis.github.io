import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../shared/firebase.js';
import { requestBackend } from '../shared/backend.js';
import { authErrorMessage, signInWith } from '../shared/sign-in.js';
import { TABS, cachedCounts, dashboardView, pickTab } from './dashboard.js';
import { formatWhen } from '../grand-slam/src/slams.js';

// Reloading the page never calls the backend: counts load only when someone opens or taps an area,
// and the Board tab is shown from what this device learned last time.
const TAB_KEY = 'hub.tab';
const BOARD_KEY = 'hub.board';
const countsKey = (area) => `hub.counts.${area}`;

function read(store, key) {
	try {
		return store.getItem(key);
	} catch {
		return null;
	}
}
function write(store, key, value) {
	try {
		if (value === null) store.removeItem(key);
		else store.setItem(key, value);
	} catch {
		// Private browsing can refuse storage; the page still works, it just forgets.
	}
}

const tabs = Object.fromEntries(TABS.map((tab) => [tab, document.querySelector(`#tab-${tab}`)]));
const panels = Object.fromEntries(TABS.map((tab) => [tab, document.querySelector(`#panel-${tab}`)]));
const signInBox = document.querySelector('#sign-in-box');
const boxes = { operations: document.querySelector('#for-you-operations'), board: document.querySelector('#for-you-board') };
const areaTiles = { operations: ['issues', 'tasks', 'logs'], board: ['board'] };
const tiles = Object.fromEntries(['issues', 'tasks', 'logs', 'board'].map((id) => [id, document.querySelector(`#tile-${id}`)]));
const IDLE = {
	operations: 'Tap to check your pending issues, tasks and unpaid work logs.',
	board: 'Tap to check the open board items you lead.',
};
const EMPTY = {
	operations: 'You\u2019re all caught up: no pending issues, open tasks or unpaid work logs.',
	board: 'You\u2019re all caught up: no open board items that you lead.',
};

let user = null;
let authKnown = false;
let signingIn = false;
let current = 'play';
const requests = { operations: 0, board: 0 };
// A #board link or a remembered Board tab can only open once sign-in is known.
const wanted = pickTab({ hash: location.hash, stored: read(localStorage, TAB_KEY), board: true });

const boardAllowed = () => Boolean(user) && read(localStorage, BOARD_KEY) === user.uid;

function select(tab, { byUser = false } = {}) {
	current = tab;
	for (const name of TABS) {
		const on = name === tab;
		tabs[name].setAttribute('aria-selected', String(on));
		tabs[name].tabIndex = on ? 0 : -1;
		panels[name].hidden = !on;
	}
	if (byUser) write(localStorage, TAB_KEY, tab);
	if (tab !== 'play' && user) showArea(tab, { load: byUser });
}

function setBoardTab(allowed) {
	tabs.board.hidden = !allowed;
	if (!allowed && current === 'board') select('play');
}

function rememberBoard(member) {
	if (member) write(localStorage, BOARD_KEY, user.uid);
	else if (read(localStorage, BOARD_KEY) === user.uid) write(localStorage, BOARD_KEY, null);
	setBoardTab(member);
}

function clearTiles(area) {
	for (const id of areaTiles[area]) {
		const tile = tiles[id];
		tile.querySelector('.tile-status').hidden = true;
		tile.querySelector('.tile-count').hidden = true;
	}
}

function setLead(area, text, button) {
	const box = boxes[area];
	box.querySelector('.for-you-lead').textContent = text;
	const check = box.querySelector('.check-button');
	check.textContent = button;
	check.disabled = button.endsWith('\u2026');
}

function render(area, result) {
	const view = dashboardView(result, area);
	clearTiles(area);
	for (const { id, count, text, detail } of view.tiles) {
		const status = tiles[id].querySelector('.tile-status');
		status.textContent = `${text} \u00b7 ${detail}`;
		status.hidden = false;
		const badge = tiles[id].querySelector('.tile-count');
		badge.textContent = String(count);
		badge.hidden = count === 0;
	}
	let lead = 'Here\u2019s what\u2019s waiting for you, shown on each app below.';
	if (view.failed) lead = 'We couldn\u2019t check right now. Open an app below to continue.';
	else if (view.empty) lead = EMPTY[area];
	else if (view.partial && !view.tiles.length) lead = 'Part of this couldn\u2019t be loaded right now. Open an app below to check.';
	else if (view.partial) lead = 'Here\u2019s what\u2019s waiting for you. Some counts couldn\u2019t be loaded right now.';
	setLead(area, lead, 'Check again');
	boxes[area].querySelector('.for-you-note').textContent = view.note;
}

async function load(area) {
	const id = ++requests[area];
	const uid = user.uid;
	setLead(area, 'Checking what\u2019s waiting for you\u2026', 'Checking\u2026');
	try {
		const result = await requestBackend(user, 'dashboard', { area });
		if (id !== requests[area] || user?.uid !== uid) return;
		write(sessionStorage, countsKey(area), JSON.stringify({ uid, at: Date.now(), result }));
		rememberBoard(result.boardMember === true);
		if (area === 'board' && result.boardMember !== true) return;
		render(area, result);
	} catch (error) {
		console.error(error);
		if (id === requests[area]) render(area, { emailVerified: true });
	}
}

// Shows counts saved in the last few minutes; otherwise loads them only if the user asked.
function showArea(area, { load: fetchNow }) {
	const saved = cachedCounts(read(sessionStorage, countsKey(area)), user.uid, Date.now());
	if (saved) render(area, saved);
	else if (fetchNow) load(area);
}

for (const [area, box] of Object.entries(boxes)) {
	box.querySelector('.check-button').addEventListener('click', () => {
		if (user) load(area);
	});
}

for (const tab of TABS) tabs[tab].addEventListener('click', () => select(tab, { byUser: true }));
document.querySelector('.tabs').addEventListener('keydown', (event) => {
	const visible = TABS.filter((tab) => !tabs[tab].hidden);
	const index = visible.indexOf(current);
	const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: visible.length - 1 }[event.key];
	if (next === undefined) return;
	event.preventDefault();
	const tab = visible[(next + visible.length) % visible.length];
	select(tab, { byUser: true });
	tabs[tab].focus();
});
window.addEventListener('hashchange', () => {
	const tab = pickTab({ hash: location.hash, stored: current, board: boardAllowed() });
	if (tab !== current) select(tab, { byUser: true });
});

// The Google and Microsoft buttons sign in right here; the counts then replace the sign-in box.
const providerButtons = [...signInBox.querySelectorAll('button[data-provider]')];
const signInMessage = document.querySelector('#sign-in-message');
for (const button of providerButtons) {
	button.addEventListener('click', async () => {
		signInMessage.textContent = '';
		for (const other of providerButtons) other.disabled = true;
		signingIn = true;
		try {
			await signInWith(button.dataset.provider);
		} catch (error) {
			signingIn = false;
			signInMessage.textContent = authErrorMessage(error);
		} finally {
			for (const other of providerButtons) other.disabled = false;
		}
	});
}

select(pickTab({ hash: location.hash, stored: read(localStorage, TAB_KEY) }));

onAuthStateChanged(auth, (next) => {
	// Set by a sign-in button here, and used once when that user arrives.
	const justSignedIn = signingIn && Boolean(next);
	if (next) signingIn = false;
	if (next?.uid !== user?.uid) {
		for (const area of Object.keys(boxes)) {
			requests[area] += 1;
			clearTiles(area);
			setLead(area, IDLE[area], 'Check what\u2019s waiting');
			boxes[area].querySelector('.for-you-note').textContent = '';
		}
	}
	user = next;
	signInBox.hidden = Boolean(user);
	boxes.operations.hidden = !user;
	if (!user) {
		write(localStorage, BOARD_KEY, null);
		for (const area of Object.keys(boxes)) write(sessionStorage, countsKey(area), null);
		setBoardTab(false);
		authKnown = true;
		return;
	}
	const firstName = user.displayName?.trim().split(/\s+/)[0];
	for (const box of Object.values(boxes)) box.querySelector('.for-you-title').textContent = firstName ? `Welcome back, ${firstName}` : 'Welcome back';
	setBoardTab(boardAllowed());
	if (!authKnown && wanted === 'board' && boardAllowed()) select('board');
	authKnown = true;
	if (current !== 'play') showArea(current, { load: justSignedIn });
	// Signing in here is an action, so also learn whether to show the Board tab.
	else if (justSignedIn) load('board');
});

// Ask the club loads its AI code only when someone opens it.
const askDialog = document.querySelector('#ask-dialog');
const askRoot = document.querySelector('#ask-club');
const askLoading = document.querySelector('#ask-loading');
let ask = null;
document.querySelector('#ask-open').addEventListener('click', () => {
	askDialog.showModal();
	ask ??= import('../ask/src/widget.js')
		.then(({ setupAsk }) => {
			askLoading.remove();
			return setupAsk(askRoot, { compact: true });
		})
		.catch((error) => {
			console.error('Ask the club could not load.', error);
			askLoading.textContent = 'Ask the club couldn\u2019t load. Please try again later.';
			ask = null;
		});
	ask.then((widget) => widget?.focus());
});
document.querySelector('#ask-close').addEventListener('click', () => askDialog.close());
askDialog.addEventListener('click', (event) => {
	if (event.target === askDialog) askDialog.close();
});
// Some embedded browsers don't turn Escape into a dialog close request.
askDialog.addEventListener('keydown', (event) => {
	if (event.key === 'Escape') askDialog.close();
});

// Grand Slam Guess: a public status document says when a round is on. A plain REST read keeps the
// Firestore SDK off the Hub.
async function showGrandSlam() {
	const url = `https://firestore.googleapis.com/v1/projects/${import.meta.env.VITE_FIREBASE_PROJECT_ID}`
		+ `/databases/(default)/documents/gsStatus/current?key=${import.meta.env.VITE_FIREBASE_API_KEY}`;
	try {
		const response = await fetch(url);
		if (!response.ok) return;
		const fields = (await response.json()).fields ?? {};
		const name = fields.name?.stringValue;
		const lockAtMs = Number(fields.lockAtMs?.integerValue ?? 0);
		if (!name) return;
		const badge = document.querySelector('#grand-slam-badge');
		badge.textContent = 'Ongoing';
		badge.className = 'badge badge-live';
		document.querySelector('#grand-slam-pitch').textContent = lockAtMs > Date.now()
			? `${name} is on! Guess the finals by ${formatWhen(new Date(lockAtMs))}. Members, join in.`
			: `${name}: guesses are closed; results after the finals.`;
	} catch (error) {
		console.warn('Grand Slam status unavailable', error);
	}
}
showGrandSlam();