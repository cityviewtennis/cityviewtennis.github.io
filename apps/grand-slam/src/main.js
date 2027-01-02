import {
	Timestamp, collection, doc, getDocs, getFirestore, onSnapshot, query, serverTimestamp, setDoc, where,
} from 'firebase/firestore';
import { setupAccount } from '../../shared/account.js';
import { requestBackend } from '../../shared/backend.js';
import { element, errorMessage, setMessage } from '../../shared/dom.js';
import { app } from '../../shared/firebase.js';
import { renderMembershipRequest } from '../../shared/membership-request.js';
import {
	DRAWS, MIN_PLAYERS, SLAMS, formatDay, formatPoints, formatWhen, leaderboard, parsePlayers, phase, pickProblem,
	seasonTable, slamId, slamName, torontoInstant, torontoParts,
} from './slams.js';
import '../../shared/styles.css';
import './grand-slam.css';

const db = getFirestore(app);
const $ = (selector) => document.querySelector(selector);
const gateCard = $('#gate-card');
const gateMessage = $('#gate-message');
const notMember = $('#not-member');
const appView = $('#app-view');
const ongoing = $('#ongoing');
const guessCard = $('#guess-card');
const guessTitle = $('#guess-title');
const guessPrize = $('#guess-prize');
const guessIntro = $('#guess-intro');
const guessForm = $('#guess-form');
const guessDraws = $('#guess-draws');
const guessSubmit = $('#guess-submit');
const guessMessage = $('#guess-message');
const boardPick = $('#board-pick');
const boardNote = $('#board-note');
const boardTable = $('#board-table');
const boardEmpty = $('#board-empty');
const yearPick = $('#year-pick');
const slamList = $('#slam-list');
const clubCard = $('#club-card');
const setupForm = $('#setup-form');
const setupYear = $('#setup-year');
const setupSlam = $('#setup-slam');
const setupStatus = $('#setup-status');
const setupMessage = $('#setup-message');
const releaseButton = $('#release-button');
const announceBox = $('#announce');
const resultForm = $('#result-form');
const resultDraws = $('#result-draws');
const resultMessage = $('#result-message');

const PHASE_LABELS = { planned: 'Coming up', open: 'Ongoing', locked: 'Guesses closed', done: 'Results' };

let currentUser = null;
// Bumped on every sign-in change, so late results from an earlier user are ignored.
let session = 0;
let stops = [];
let stopGuess = null;
let clock = null;
let slams = new Map();
let owner = false;
let myPid = '';
let myGuess = null;
let guessSlamId = '';
let guessBuilt = '';
let setupBuilt = '';
let statusDoc = null;
let busy = false;

const toDate = (value) => (value?.toDate ? value.toDate() : value instanceof Date ? value : null);
const millis = (value) => toDate(value)?.getTime() ?? 0;
const thisYear = () => Number(torontoParts(new Date()).date.slice(0, 4));

for (const slam of SLAMS) setupSlam.append(option(slam.key, slam.name));

function option(value, text) {
	const node = element('option', '', text);
	node.value = String(value);
	return node;
}

function readSlam(snapshot) {
	const data = snapshot.data({ serverTimestamps: 'estimate' });
	return {
		...data,
		id: snapshot.id,
		lockAt: toDate(data.lockAt),
		finals: data.finals ?? {},
		players: { women: data.players?.women ?? [], men: data.players?.men ?? [] },
		leaderboard: data.leaderboard ?? [],
	};
}

// A stable, anonymous ID per member for the leaderboards, so seasons add up without showing user IDs.
async function personId(uid) {
	const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`gs:${uid}`));
	return [...new Uint8Array(bytes)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function stopAll() {
	for (const stop of stops) stop();
	stops = [];
	stopGuess?.();
	stopGuess = null;
	clearInterval(clock);
	clock = null;
	slams = new Map();
	myGuess = null;
	guessSlamId = '';
	guessBuilt = '';
	setupBuilt = '';
	statusDoc = null;
}

function onUserChanged(user) {
	session += 1;
	stopAll();
	currentUser = user;
	appView.hidden = true;
	clubCard.hidden = true;
	notMember.hidden = true;
	gateCard.hidden = !user;
	if (user) join();
}

async function join() {
	const id = session;
	const user = currentUser;
	if (!user.emailVerified) {
		setMessage(gateMessage, 'Verify your email first (see below), then reload this page.', 'error');
		return;
	}
	setMessage(gateMessage, 'Checking your membership…');
	try {
		const result = await requestBackend(user, 'joinGrandSlam');
		if (id !== session) return;
		if (!result.member) {
			setMessage(gateMessage, '');
			renderMembershipRequest(notMember, {
				user,
				app: 'grand-slam',
				reason: 'it can’t play Grand Slam Guess.',
				onMember: () => {
					if (id !== session) return;
					notMember.hidden = true;
					join();
				},
			});
			notMember.hidden = false;
			return;
		}
		owner = result.owner === true;
		myPid = await personId(user.uid);
		if (id !== session) return;
		gateCard.hidden = true;
		appView.hidden = false;
		clubCard.hidden = !owner;
		listen(id);
	} catch (error) {
		if (id === session) setMessage(gateMessage, errorMessage(error, 'Couldn’t open Grand Slam Guess. Reload the page to try again.'), 'error');
	}
}

function listenError(error) {
	console.error('Grand Slam Guess listener failed', error);
	setMessage($('#message'), 'Lost the connection. Reload the page to continue.', 'error');
}

function listen(id) {
	stops.push(onSnapshot(collection(db, 'gsSlams'), (snapshot) => {
		if (id !== session) return;
		slams = new Map(snapshot.docs.map((item) => [item.id, readSlam(item)]));
		render();
	}, listenError));
	if (owner) {
		stops.push(onSnapshot(doc(db, 'gsStatus', 'current'), (snapshot) => {
			if (id !== session) return;
			statusDoc = snapshot.exists() ? snapshot.data() : {};
			syncStatus();
		}, listenError));
	}
	// Guesses close on time without a reload.
	clock = setInterval(() => {
		if (id === session) render();
	}, 30000);
}

// The Slam members care about now: one taking guesses, else one waiting for its finals.
function currentSlam(now = Date.now()) {
	const list = [...slams.values()].sort((a, b) => millis(a.lockAt) - millis(b.lockAt));
	return list.find((slam) => phase(slam, now) === 'open') ?? list.find((slam) => phase(slam, now) === 'locked') ?? null;
}

function finalsText(slam) {
	const days = DRAWS.filter((draw) => slam.finals?.[draw.key]).map((draw) => `${formatDay(slam.finals[draw.key])} (${draw.key})`);
	return days.join(' · ');
}

function render() {
	renderOngoing();
	renderGuessCard();
	renderYears();
	renderSlamList();
	renderBoardPicker();
	renderBoard();
	if (owner) {
		renderSetup();
		syncStatus();
	}
}

function renderOngoing() {
	const slam = currentSlam();
	ongoing.hidden = !slam;
	if (!slam) return;
	const open = phase(slam) === 'open';
	ongoing.className = `gs-ongoing${open ? '' : ' gs-ongoing-locked'}`;
	const text = open
		? `${slam.name} is on! Guesses close ${formatWhen(slam.lockAt)}. ${owner ? '' : myGuess ? 'Your guesses are in; you can still change them.' : 'Join in: make your guesses below.'}`
		: `${slam.name}: guesses are closed. Results after the finals${slam.finals ? `, ${finalsText(slam)}` : ''}.`;
	ongoing.replaceChildren(element('span', 'gs-ongoing-dot', ''), element('strong', '', 'Ongoing'), element('span', '', text));
}

function watchGuess(id) {
	stopGuess?.();
	myGuess = null;
	guessSlamId = id;
	const mine = session;
	stopGuess = onSnapshot(doc(db, 'gsGuesses', `${id}_${currentUser.uid}`), (snapshot) => {
		if (mine !== session) return;
		myGuess = snapshot.exists() ? snapshot.data() : null;
		renderGuessCard();
		renderOngoing();
	}, listenError);
}

function radio(name, value, text, checked) {
	const label = element('label', '');
	const input = element('input', '');
	input.type = 'radio';
	input.name = name;
	input.value = value;
	input.checked = checked;
	label.append(input, element('span', '', text));
	return label;
}

// One final: two finalists, the champion (one of them) and the score. Used for guesses and for results.
function drawFields(prefix, draw, players, pick, disabled) {
	const fieldset = element('fieldset', 'gs-draw');
	fieldset.disabled = disabled;
	fieldset.append(element('legend', '', draw.label));
	const row = element('div', 'gs-row');
	const selects = [0, 1].map((index) => {
		const field = element('div', 'field');
		const select = element('select', '');
		select.id = `${prefix}-${draw.key}-f${index}`;
		const label = element('label', '', `Finalist ${index + 1}`);
		label.htmlFor = select.id;
		select.append(option('', 'Choose…'), ...players.map((name) => option(name, name)));
		select.value = players.includes(pick?.finalists?.[index]) ? pick.finalists[index] : '';
		field.append(label, select);
		row.append(field);
		return select;
	});
	const championName = `${prefix}-${draw.key}-champion`;
	const champion = element('fieldset', 'fieldset-plain');
	champion.append(element('legend', 'label', 'Champion'));
	const championChoices = element('div', 'gs-segmented');
	champion.append(championChoices);
	const renderChampion = () => {
		const chosen = [...new Set(selects.map((select) => select.value).filter(Boolean))];
		const current = fieldset.querySelector(`input[name="${championName}"]:checked`)?.value ?? pick?.champion;
		championChoices.replaceChildren(...(chosen.length
			? chosen.map((name) => radio(championName, name, name, name === current))
			: [element('span', 'muted small', 'Pick the finalists first.')]));
	};
	for (const select of selects) select.addEventListener('change', renderChampion);
	renderChampion();
	const score = element('fieldset', 'fieldset-plain');
	score.append(element('legend', 'label', 'Score (champion’s sets first)'));
	const scoreChoices = element('div', 'gs-segmented');
	scoreChoices.append(...draw.scores.map((value) => radio(`${prefix}-${draw.key}-score`, value, value, value === pick?.score)));
	score.append(scoreChoices);
	fieldset.append(row, champion, score);
	return fieldset;
}

function readPick(prefix, drawKey) {
	return {
		finalists: [0, 1].map((index) => $(`#${prefix}-${drawKey}-f${index}`)?.value || ''),
		champion: document.querySelector(`input[name="${prefix}-${drawKey}-champion"]:checked`)?.value || '',
		score: document.querySelector(`input[name="${prefix}-${drawKey}-score"]:checked`)?.value || '',
	};
}

const isBlank = (pick) => !pick.finalists.some(Boolean) && !pick.champion && !pick.score;

// Reads the picks of every draw in a form; blank draws are skipped. Returns { picks } or { problem }.
function readPicks(prefix, slam) {
	const picks = {};
	for (const draw of DRAWS) {
		const players = slam.players[draw.key];
		if (!players.length) continue;
		const pick = readPick(prefix, draw.key);
		if (isBlank(pick)) continue;
		const problem = pickProblem(pick, players, draw);
		if (problem) return { problem: `${draw.label}: ${problem}` };
		picks[draw.key] = pick;
	}
	return { picks };
}

function renderGuessCard() {
	const slam = currentSlam();
	guessCard.hidden = !slam;
	if (!slam) {
		stopGuess?.();
		stopGuess = null;
		guessSlamId = '';
		return;
	}
	if (!owner && slam.id !== guessSlamId) watchGuess(slam.id);
	const state = phase(slam);
	guessTitle.textContent = `Your guesses: ${slam.name}`;
	guessPrize.hidden = !slam.prize;
	guessPrize.textContent = slam.prize ? `Prize: ${slam.prize}` : '';
	if (owner) {
		guessIntro.textContent = 'The club account runs the game and doesn’t guess. Members’ guesses stay private; you see them only as points when you publish the results.';
		guessForm.hidden = true;
		return;
	}
	// Rebuilding the form would wipe unsaved choices, so only rebuild when something it shows changed.
	const built = JSON.stringify([slam.id, state, slam.players, millis(myGuess?.updatedAt)]);
	if (built === guessBuilt) return;
	guessBuilt = built;
	guessForm.hidden = false;
	const open = state === 'open';
	guessSubmit.hidden = !open;
	if (open) {
		guessIntro.textContent = `Guesses close ${formatWhen(slam.lockAt)} (Toronto time). Pick one or both finals; you can change your picks until then.${myGuess ? ` Last saved ${formatWhen(toDate(myGuess.updatedAt) ?? new Date())}.` : ''}`;
	} else {
		guessIntro.textContent = myGuess
			? `Guesses are closed. Your picks are below; results after the finals${finalsText(slam) ? ` (${finalsText(slam)})` : ''}.`
			: 'Guesses are closed, and you didn’t enter this round. Watch for the next Slam!';
	}
	guessDraws.replaceChildren(...DRAWS
		.filter((draw) => slam.players[draw.key].length)
		.map((draw) => drawFields('guess', draw, slam.players[draw.key], myGuess?.picks?.[draw.key], !open)));
	if (!currentUser.displayName) {
		setMessage(guessMessage, 'Tip: choose a display name (below) so the leaderboard shows who you are.');
	}
}

guessForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const slam = currentSlam();
	if (!slam || busy) return;
	if (phase(slam) !== 'open') {
		setMessage(guessMessage, 'Guesses for this Slam are closed.', 'error');
		return;
	}
	const { picks, problem } = readPicks('guess', slam);
	if (problem) {
		setMessage(guessMessage, problem, 'error');
		return;
	}
	if (!Object.keys(picks).length) {
		setMessage(guessMessage, 'Make at least one guess first.', 'error');
		return;
	}
	busy = true;
	guessSubmit.disabled = true;
	setMessage(guessMessage, 'Saving…');
	try {
		await setDoc(doc(db, 'gsGuesses', `${slam.id}_${currentUser.uid}`), {
			uid: currentUser.uid,
			slamId: slam.id,
			name: (currentUser.displayName || '').trim().slice(0, 40) || 'Club member',
			picks,
			createdAt: myGuess?.createdAt ?? serverTimestamp(),
			updatedAt: serverTimestamp(),
		});
		setMessage(guessMessage, 'Saved. Good luck!', 'success');
	} catch (error) {
		console.error('Saving guesses failed', error);
		setMessage(guessMessage, phase(slam) === 'open' ? 'Couldn’t save your guesses. Please try again.' : 'Guesses for this Slam are closed.', 'error');
	} finally {
		busy = false;
		guessSubmit.disabled = false;
	}
});

function years() {
	const found = new Set([thisYear(), ...[...slams.values()].map((slam) => slam.year)]);
	return [...found].filter(Number.isInteger).sort((a, b) => b - a);
}

function renderYears() {
	const list = years();
	const wanted = Number(yearPick.value) || currentSlam()?.year || thisYear();
	if (yearPick.childElementCount !== list.length || [...yearPick.options].some((item, index) => Number(item.value) !== list[index])) {
		yearPick.replaceChildren(...list.map((year) => option(year, String(year))));
	}
	yearPick.value = String(list.includes(wanted) ? wanted : list[0]);
}

yearPick.addEventListener('change', () => {
	renderSlamList();
	renderBoardPicker();
	renderBoard();
});

function renderSlamList() {
	const year = Number(yearPick.value);
	slamList.replaceChildren(...SLAMS.map(({ key, name }) => {
		const slam = slams.get(slamId(year, key));
		const state = slam ? phase(slam) : 'planned';
		const li = element('li', 'gs-slam');
		const head = element('div', 'gs-slam-head');
		head.append(element('strong', '', name), element('span', `badge gs-badge-${state}`, PHASE_LABELS[state]));
		li.append(head, element('p', 'muted small', slam && finalsText(slam) ? `Finals: ${finalsText(slam)}` : 'Final dates to be announced'));
		if (slam?.status === 'done') {
			const champions = DRAWS.map((draw) => slam.result?.[draw.key]).filter(Boolean)
				.map((result) => `${result.champion} (${result.score})`);
			if (champions.length) li.append(element('p', 'small', `Champions: ${champions.join(' · ')}`));
		}
		return li;
	}));
}

function doneSlams(year) {
	return SLAMS.map(({ key }) => slams.get(slamId(year, key))).filter((slam) => slam?.status === 'done');
}

function renderBoardPicker() {
	const year = Number(yearPick.value);
	const done = doneSlams(year);
	const choices = [...done.map((slam) => [slam.id, slam.name]), ...(done.length ? [[`season-${year}`, `Season ${year}`]] : [])];
	const previous = boardPick.value;
	boardPick.replaceChildren(...choices.map(([value, text]) => option(value, text)));
	boardPick.hidden = !choices.length;
	if (choices.some(([value]) => value === previous)) boardPick.value = previous;
	else if (done.length) boardPick.value = done[done.length - 1].id;
}

boardPick.addEventListener('change', renderBoard);

function cell(tag, text, className = '') {
	return element(tag, className, text);
}

function nameCell(row) {
	const td = cell('td', row.name);
	if (row.pid === myPid) td.append(element('span', 'gs-you', ' (you)'));
	return td;
}

function renderBoard() {
	const value = boardPick.value;
	const year = Number(yearPick.value);
	boardNote.textContent = '';
	if (!value) {
		boardTable.replaceChildren();
		boardEmpty.hidden = false;
		return;
	}
	if (value.startsWith('season-')) {
		const done = doneSlams(year);
		const rows = seasonTable(done);
		boardNote.textContent = `Points from ${done.map((slam) => SLAMS.find((item) => item.key === slam.key).name).join(', ')}. Equal totals share a place.`;
		const head = element('tr', '');
		head.append(cell('th', '#'), cell('th', 'Member'), ...done.map((slam) => cell('th', slam.key.toUpperCase(), 'gs-num')), cell('th', 'Total', 'gs-num'));
		boardTable.replaceChildren(element('thead', ''), element('tbody', ''));
		boardTable.tHead.append(head);
		boardTable.tBodies[0].append(...rows.map((row) => {
			const tr = element('tr', row.pid === myPid ? 'is-me' : '');
			tr.append(cell('td', String(row.rank)), nameCell(row),
				...done.map((slam) => cell('td', row.slams[slam.key] == null ? '–' : formatPoints(row.slams[slam.key]), 'gs-num')),
				cell('td', formatPoints(row.points), 'gs-num gs-total'));
			return tr;
		}));
		boardEmpty.hidden = rows.length > 0;
		return;
	}
	const slam = slams.get(value);
	const rows = slam?.leaderboard ?? [];
	if (slam?.prize && rows.length) boardNote.textContent = `Prize: ${slam.prize}. Winner: ${rows[0].name}. Ties go to the earliest final entry.`;
	const head = element('tr', '');
	head.append(cell('th', '#'), cell('th', 'Member'), cell('th', 'Women', 'gs-num'), cell('th', 'Men', 'gs-num'), cell('th', 'Points', 'gs-num'));
	boardTable.replaceChildren(element('thead', ''), element('tbody', ''));
	boardTable.tHead.append(head);
	boardTable.tBodies[0].append(...rows.map((row) => {
		const tr = element('tr', row.pid === myPid ? 'is-me' : '');
		tr.append(cell('td', String(row.rank)), nameCell(row), cell('td', formatPoints(row.women), 'gs-num'),
			cell('td', formatPoints(row.men), 'gs-num'), cell('td', formatPoints(row.points), 'gs-num gs-total'));
		return tr;
	}));
	boardEmpty.hidden = rows.length > 0;
}

// Club controls: set a Slam up, release it, then publish the results.
function setupTarget() {
	const year = Number(setupYear.value);
	return { year, key: setupSlam.value, id: slamId(year, setupSlam.value), slam: slams.get(slamId(year, setupSlam.value)) };
}

function renderSetup() {
	if (!setupYear.value) {
		const current = currentSlam();
		setupYear.value = String(current?.year ?? thisYear());
		if (current) setupSlam.value = current.key;
	}
	const { id, slam } = setupTarget();
	const built = JSON.stringify([id, millis(slam?.updatedAt)]);
	if (built === setupBuilt) return;
	setupBuilt = built;
	$('#final-women').value = slam?.finals?.women ?? '';
	$('#final-men').value = slam?.finals?.men ?? '';
	$('#players-women').value = (slam?.players.women ?? []).join('\n');
	$('#players-men').value = (slam?.players.men ?? []).join('\n');
	$('#setup-prize').value = slam?.prize ?? '';
	const lock = slam?.lockAt ? torontoParts(slam.lockAt) : { date: '', time: '' };
	$('#lock-date').value = lock.date;
	$('#lock-time').value = lock.time;
	const state = slam ? phase(slam) : 'new';
	setupStatus.textContent = slam
		? `Status: ${PHASE_LABELS[state]}${slam.announcedAt ? ' · members emailed' : ''}`
		: 'Not set up yet';
	releaseButton.hidden = !slam || slam.status !== 'planned';
	resultForm.hidden = !slam || slam.status === 'planned' || !DRAWS.some((draw) => slam.players[draw.key].length);
	if (!resultForm.hidden) {
		resultDraws.replaceChildren(...DRAWS
			.filter((draw) => slam.players[draw.key].length)
			.map((draw) => drawFields('result', draw, slam.players[draw.key], slam.result?.[draw.key], false)));
	}
}

for (const input of [setupYear, setupSlam]) {
	input.addEventListener('change', () => {
		setupBuilt = '';
		setMessage(setupMessage, '');
		setMessage(resultMessage, '');
		renderSetup();
	});
}

// Reads the setup form; returns { values } or { problem }.
function setupValues({ year, key }) {
	if (!Number.isInteger(year) || year < 2026 || year > 2100) return { problem: 'Enter a valid year.' };
	const women = parsePlayers($('#players-women').value);
	const men = parsePlayers($('#players-men').value);
	const problem = (women.problem && `Women: ${women.problem}`) || (men.problem && `Men: ${men.problem}`);
	if (problem) return { problem };
	const lockDate = $('#lock-date').value;
	const lockTime = $('#lock-time').value;
	const lockAt = lockDate && lockTime ? torontoInstant(lockDate, lockTime) : null;
	if ((lockDate || lockTime) && !lockAt) return { problem: 'Enter both the closing date and time.' };
	return {
		values: {
			year,
			key,
			name: slamName(key, year),
			finals: { women: $('#final-women').value, men: $('#final-men').value },
			players: { women: women.players, men: men.players },
			prize: $('#setup-prize').value.trim().slice(0, 200),
			lockAt: lockAt ? Timestamp.fromDate(lockAt) : null,
			updatedAt: serverTimestamp(),
		},
	};
}

async function saveSlam(release) {
	const target = setupTarget();
	const { values, problem } = setupValues(target);
	if (problem) {
		setMessage(setupMessage, problem, 'error');
		return;
	}
	if (release) {
		if (!values.lockAt || values.lockAt.toMillis() <= Date.now()) {
			setMessage(setupMessage, 'Set a closing time in the future before releasing.', 'error');
			return;
		}
		if (!DRAWS.some((draw) => values.players[draw.key].length >= MIN_PLAYERS)) {
			setMessage(setupMessage, 'Enter the top 8 or top 16 for at least one draw before releasing.', 'error');
			return;
		}
		if (!window.confirm(`Release ${values.name}? Members can start guessing right away${announceBox.checked ? ', and the members mailing list gets an email' : ''}.`)) return;
	}
	const existing = target.slam;
	const data = {
		...values,
		status: release ? 'open' : existing?.status ?? 'planned',
		...(existing ? {} : { result: null, leaderboard: [] }),
	};
	setMessage(setupMessage, release ? 'Releasing…' : 'Saving…');
	try {
		await setDoc(doc(db, 'gsSlams', target.id), data, { merge: true });
		if (release && announceBox.checked) {
			setMessage(setupMessage, 'Released. Emailing the members list…');
			const result = await requestBackend(currentUser, 'gsAnnounce', { slamId: target.id });
			setMessage(setupMessage, result.sent ? 'Released, and the members list was emailed.' : 'Released. The members list was already emailed about this round.', 'success');
		} else {
			setMessage(setupMessage, release ? 'Released.' : 'Saved.', 'success');
		}
	} catch (error) {
		console.error('Saving the Slam failed', error);
		setMessage(setupMessage, errorMessage(error, 'Couldn’t save. Please try again.'), 'error');
	}
}

setupForm.addEventListener('submit', (event) => {
	event.preventDefault();
	saveSlam(false);
});
releaseButton.addEventListener('click', () => saveSlam(true));

resultForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const { id, slam } = setupTarget();
	if (!slam) return;
	const { picks: result, problem } = readPicks('result', slam);
	if (problem) {
		setMessage(resultMessage, problem, 'error');
		return;
	}
	if (!Object.keys(result).length) {
		setMessage(resultMessage, 'Enter at least one final’s result.', 'error');
		return;
	}
	if (phase(slam) === 'open' && !window.confirm('Guesses haven’t closed yet. Publishing ends the round now. Continue?')) return;
	setMessage(resultMessage, 'Scoring everyone’s guesses…');
	try {
		const snapshot = await getDocs(query(collection(db, 'gsGuesses'), where('slamId', '==', id)));
		const guesses = await Promise.all(snapshot.docs.map(async (item) => {
			const data = item.data();
			return { pid: await personId(data.uid), name: data.name, picks: data.picks, at: millis(data.updatedAt) };
		}));
		const rows = leaderboard(guesses, result);
		await setDoc(doc(db, 'gsSlams', id), {
			status: 'done', result, leaderboard: rows, updatedAt: serverTimestamp(),
		}, { merge: true });
		setMessage(resultMessage, `Published. ${rows.length} member${rows.length === 1 ? '' : 's'} on the leaderboard.`, 'success');
	} catch (error) {
		console.error('Publishing the results failed', error);
		setMessage(resultMessage, 'Couldn’t publish the results. Please try again.', 'error');
	}
});

// The Club Hub reads gsStatus/current without signing in to show "Ongoing"; the club account keeps it in step.
function syncStatus() {
	if (!owner || statusDoc === null) return;
	const slam = currentSlam();
	const wanted = slam
		? { slamId: slam.id, name: slam.name, lockAtMs: millis(slam.lockAt), finals: { women: slam.finals.women ?? '', men: slam.finals.men ?? '' } }
		: { slamId: '', name: '', lockAtMs: 0, finals: { women: '', men: '' } };
	const have = {
		slamId: statusDoc.slamId ?? '', name: statusDoc.name ?? '', lockAtMs: statusDoc.lockAtMs ?? 0,
		finals: { women: statusDoc.finals?.women ?? '', men: statusDoc.finals?.men ?? '' },
	};
	if (JSON.stringify(wanted) === JSON.stringify(have)) return;
	statusDoc = wanted;
	setDoc(doc(db, 'gsStatus', 'current'), wanted).catch((error) => console.error('Updating the Hub status failed', error));
}

setupAccount({ onUserChanged });
