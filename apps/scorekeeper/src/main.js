import {
	Timestamp, collection, deleteField, doc, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { setupAccount } from '../../shared/account.js';
import { requestBackend } from '../../shared/backend.js';
import { element, errorMessage, setMessage } from '../../shared/dom.js';
import { renderMembershipRequest } from '../../shared/membership-request.js';
import { formatDate, torontoNow } from '../../shared/toronto-time.js';
import { matchOptions, renderBoard, sideName, statusLabel } from './board.js';
import { db } from './data.js';
import { emailProblem, parseEmails } from './people.js';
import {
	COURTS, MEMBER_HOURS, OWNER_HOURS, courtGrid, hourLabel, privateStubs, startOptions, timeRange,
} from './schedule.js';
import { BALLS, FORMATS, scoreLine, scoreMatch } from './score.js';
import '../../shared/styles.css';
import './scorekeeper.css';

const $ = (selector) => document.querySelector(selector);
const homeView = $('#home-view');
const matchView = $('#match-view');
const listDate = $('#list-date');
const matchList = $('#match-list');
const listEmpty = $('#list-empty');
const claimStatus = $('#claim-status');
const claimForm = $('#claim-form');
const claimIntro = $('#claim-intro');
const claimCourts = $('#claim-courts');
const claimStart = $('#claim-start');
const claimHours = $('#claim-hours');
const claimSubmit = $('#claim-submit');
const claimMessage = $('#claim-message');
const notMember = $('#not-member');
const grid = $('#court-grid');
const stage = $('#stage');
const board = $('#board');
const pad = $('#umpire-pad');
const pointA = $('#point-a');
const pointB = $('#point-b');
const undoButton = $('#undo-button');
const timerClear = $('#timer-clear');
const endButton = $('#end-button');
const padMessage = $('#pad-message');
const setupCard = $('#setup-card');
const setupForm = $('#setup-form');
const setupMessage = $('#setup-message');
const namesCard = $('#names-card');
const namesForm = $('#names-form');
const settingsMessage = $('#settings-message');
const ownerCard = $('#owner-card');
const ownerForm = $('#owner-form');
const ownerMessage = $('#owner-message');
const fullscreenButton = $('#fullscreen-button');
const message = $('#message');

const SCALE_KEY = 'scorekeeper-scale';
let currentUser = null;
let role = { member: false, owner: false, checked: false };
let session = 0;
let matches = [];
let match = null;
let stopList = null;
let stopMatch = null;
let stopContacts = null;
let contacts = null;
let ticker = null;
let wakeLock = null;
let busy = false;

for (const [value, { label }] of Object.entries(FORMATS)) claimOption($('#match-format'), value, label);
for (const [value, { label }] of Object.entries(BALLS)) claimOption($('#match-balls'), value, label);
for (const court of COURTS) claimCourts.append(segment('claim-court', court, `Court ${court}`, court === 1));

function claimOption(select, value, label) {
	const option = element('option', '', label);
	option.value = value;
	select.append(option);
}

function segment(name, value, label, checked) {
	const wrapper = element('label', '');
	const input = element('input', '');
	input.type = 'radio';
	input.name = name;
	input.value = String(value);
	input.checked = checked;
	wrapper.append(input, element('span', '', label));
	return wrapper;
}

function showError(node, error, text) {
	console.error(text, error);
	setMessage(node, text, 'error');
}

// Backend errors are written for users, such as "That court is already claimed…".
function showBackendError(node, error, fallback) {
	console.error(fallback, error);
	setMessage(node, errorMessage(error, fallback), 'error');
}

function myEmail() {
	return currentUser?.emailVerified ? currentUser.email.toLowerCase() : '';
}

function fromSnapshot(snapshot) {
	const data = snapshot.data({ serverTimestamps: 'estimate' });
	const date = (value) => (value?.toDate ? value.toDate() : null);
	return {
		id: snapshot.id,
		...data,
		points: data.points || '',
		emailTo: Array.isArray(data.emailTo) ? data.emailTo : [],
		startsAt: date(data.startsAt),
		endsAt: date(data.endsAt),
		lastPointAt: date(data.lastPointAt),
		timer: data.timer ? { label: data.timer.label, endsAt: date(data.timer.endsAt) } : null,
	};
}

function today() {
	return torontoNow().date;
}

// Routing: the match list, or one match at ?match=<id>.
function matchIdFromUrl() {
	return new URLSearchParams(window.location.search).get('match');
}

function go(matchId) {
	const url = matchId ? `?match=${encodeURIComponent(matchId)}` : window.location.pathname;
	window.history.pushState(null, '', url);
	route();
}

function route() {
	if (!currentUser) return;
	const matchId = matchIdFromUrl();
	stopMatch?.();
	stopMatch = null;
	stopContacts?.();
	stopContacts = null;
	contacts = null;
	match = null;
	clearInterval(ticker);
	homeView.hidden = Boolean(matchId);
	matchView.hidden = !matchId;
	if (matchId) openMatch(matchId);
	else releaseWakeLock();
	window.scrollTo(0, 0);
}

// Match list and court grid for one day, kept live. Everyone reads the public matches and the claimed
// hours; umpires also read their own (possibly private) matches. Other private matches show as placeholders.
function watchDay(date) {
	stopList?.();
	const id = session;
	const parts = { public: null, slots: null, mine: [] };
	const update = () => {
		if (id !== session || !parts.public || !parts.slots) return;
		const listed = [...new Map([...parts.public, ...parts.mine].map((item) => [item.id, item])).values()];
		matches = [...listed, ...privateStubs(parts.slots, listed)].sort((a, b) => a.startHour - b.startHour || a.court - b.court);
		renderList();
		renderGrid();
		renderClaimForm();
	};
	const listen = (name, source, map) => onSnapshot(source, (snapshot) => {
		parts[name] = snapshot.docs.map(map);
		update();
	}, (error) => showError(message, error, 'Couldn’t load matches. Reload the page to try again.'));
	const matchesRef = collection(db, 'scoreMatches');
	const stops = [
		listen('public', query(matchesRef, where('date', '==', date), where('private', '==', false)), fromSnapshot),
		listen('slots', query(collection(db, 'scoreSlots'), where('date', '==', date)), (snapshot) => ({ id: snapshot.id, ...snapshot.data() })),
	];
	if (myEmail()) stops.push(listen('mine', query(matchesRef, where('date', '==', date), where('umpireEmail', '==', myEmail())), fromSnapshot));
	stopList = () => stops.forEach((stop) => stop());
}

function renderList() {
	matchList.replaceChildren(...matches.map((item) => {
		const link = element('a', 'sk-match-link');
		link.href = `?match=${item.id}`;
		link.addEventListener('click', (event) => {
			event.preventDefault();
			go(item.id);
		});
		const top = element('span', 'sk-match-top');
		const where = element('span', 'sk-match-where', `Court ${item.court} · ${timeRange(item.startHour, item.hours)}`);
		if (item.stub) {
			top.append(where, element('span', 'sk-status sk-status-private', 'Private'));
			link.append(top, element('span', 'sk-match-names', 'Private match'));
		} else {
			const score = scoreMatch(matchOptions(item), item.points);
			const names = item.sideA || item.sideB ? `${sideName(item, 'A')} vs ${sideName(item, 'B')}` : `Umpire ${item.umpireName || item.umpireEmail}`;
			top.append(where, element('span', `sk-status sk-status-${item.status}`, statusLabel(item, score)));
			link.append(top, element('span', 'sk-match-names', item.private ? `${names} · Private` : names));
			const line = scoreLine(score);
			if (item.pointCount > 0 && line) link.append(element('span', 'sk-match-score', line));
		}
		const li = element('li', '');
		li.append(link);
		return li;
	}));
	listEmpty.hidden = matches.length > 0;
}

function renderGrid() {
	const head = element('tr', '');
	head.append(element('th', '', ''), ...COURTS.map((court) => element('th', '', `Court ${court}`)));
	const rows = courtGrid(matches).map(({ hour, cells }) => {
		const tr = element('tr', '');
		tr.append(element('th', '', hourLabel(hour)));
		for (const cell of cells) {
			const status = cell?.stub ? 'private' : cell?.status;
			const td = element('td', cell ? `sk-cell-taken sk-cell-${status}` : 'sk-cell-free');
			if (cell?.stub) {
				td.textContent = 'Private';
				td.title = 'Private match';
			} else if (cell) {
				td.textContent = cell.sideA ? `${sideName(cell, 'A')} v ${sideName(cell, 'B')}` : cell.umpireName || 'Claimed';
				td.title = `Umpire ${cell.umpireName || cell.umpireEmail}`;
			}
			tr.append(td);
		}
		return tr;
	});
	grid.replaceChildren(head, ...rows);
}

function checkedValue(name) {
	return Number(document.querySelector(`input[name="${name}"]:checked`)?.value);
}

// Members claim today only; the owner claims on whichever day the list shows.
function renderClaimForm() {
	if (!role.checked) return;
	const canClaim = role.owner || (role.member && listDate.value === today());
	claimForm.hidden = !canClaim;
	if (role.member && !role.owner && listDate.value !== today()) {
		claimStatus.hidden = false;
		claimStatus.textContent = 'Members can claim a court for today only. Switch back to today to claim one.';
	} else if (role.member || role.owner) {
		claimStatus.hidden = true;
	}
	if (!canClaim) return;
	const hoursChoices = role.owner ? OWNER_HOURS : MEMBER_HOURS;
	if (claimHours.childElementCount !== hoursChoices.length) {
		claimHours.replaceChildren(...hoursChoices.map((hours) => segment('claim-hours', hours, `${hours} h`, hours === 2)));
	}
	claimIntro.textContent = role.owner
		? `Claim a court on ${formatDate(listDate.value)}. With the club account you can claim up to 4 hours on any day.`
		: 'Claim a court for today, up to 2 hours a day. Once claimed, nobody else can claim that court and time.';
	const court = checkedValue('claim-court');
	const hours = checkedValue('claim-hours');
	const isToday = listDate.value === today();
	const options = startOptions({ matches, court, hours, currentHour: isToday ? Math.floor(torontoNow().minutes / 60) : null });
	const previous = Number(claimStart.value);
	claimStart.replaceChildren(...options.map((start) => {
		const option = element('option', '', timeRange(start, hours));
		option.value = String(start);
		option.selected = start === previous;
		return option;
	}));
	claimSubmit.disabled = options.length === 0 || busy;
	if (!options.length) setMessage(claimMessage, `Court ${court} has no free ${hours}-hour slot left that day.`);
	else if (claimMessage.dataset.tone !== 'error') setMessage(claimMessage, '');
}

claimCourts.addEventListener('change', renderClaimForm);
claimHours.addEventListener('change', renderClaimForm);
listDate.addEventListener('change', () => {
	if (!listDate.value) listDate.value = today();
	setMessage(claimMessage, '');
	watchDay(listDate.value);
});

claimForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	if (busy || !claimStart.value) return;
	busy = true;
	claimSubmit.disabled = true;
	setMessage(claimMessage, 'Claiming…');
	try {
		const result = await requestBackend(currentUser, 'claimCourt', {
			court: checkedValue('claim-court'),
			startHour: Number(claimStart.value),
			hours: checkedValue('claim-hours'),
			date: listDate.value,
		});
		setMessage(claimMessage, '');
		go(result.matchId);
	} catch (error) {
		showBackendError(claimMessage, error, 'Couldn’t claim the court. Please try again.');
	} finally {
		busy = false;
		claimSubmit.disabled = false;
	}
});

async function checkRole(user, id) {
	if (!user.emailVerified) {
		claimStatus.textContent = 'Verify your email (see below) to umpire a match.';
		return;
	}
	try {
		const result = await requestBackend(user, 'checkScoreUmpire');
		if (id !== session) return;
		role = { member: result.member === true, owner: result.owner === true, checked: true };
		if (!role.member && !role.owner) {
			claimStatus.hidden = true;
			renderMembershipRequest(notMember, {
				user,
				app: 'scorekeeper',
				reason: 'it can’t umpire a match. You can still follow every match.',
				onMember: () => {
					if (id !== session) return;
					role.member = true;
					notMember.hidden = true;
					renderClaimForm();
					if (match) renderMatch();
				},
			});
			notMember.hidden = false;
		}
		renderClaimForm();
		if (match) renderMatch();
	} catch (error) {
		if (id === session) showBackendError(claimStatus, error, 'Couldn’t check whether you can umpire. Reload the page to try again.');
	}
}

// One match: the live board, plus the umpire's and owner's controls.
function openMatch(matchId) {
	const id = session;
	board.replaceChildren(element('p', 'sk-loading', 'Loading…'));
	for (const node of [pad, setupCard, namesCard, ownerCard]) node.hidden = true;
	let filledSetup = false;
	stopMatch = onSnapshot(doc(db, 'scoreMatches', matchId), (snapshot) => {
		if (id !== session) return;
		if (!snapshot.exists()) {
			match = null;
			board.replaceChildren(element('p', 'sk-loading', 'This match was deleted or doesn’t exist.'));
			for (const node of [pad, setupCard, namesCard, ownerCard]) node.hidden = true;
			return;
		}
		match = fromSnapshot(snapshot);
		if (!stopContacts && myEmail() && myEmail() === match.umpireEmail) watchContacts(matchId, id);
		if (!filledSetup || match.status === 'scheduled' && !setupForm.contains(document.activeElement)) {
			fillSetup();
			filledSetup = true;
		}
		renderMatch();
	}, (error) => {
		if (id !== session) return;
		if (error.code === 'permission-denied') {
			match = null;
			board.replaceChildren(element('p', 'sk-loading', 'This match is private. Only its umpire, its players and the club can see it.'));
			for (const node of [pad, setupCard, namesCard, ownerCard]) node.hidden = true;
			return;
		}
		showError(message, error, 'Couldn’t load this match. Reload the page to try again.');
	});
	clearInterval(ticker);
	// Timers and reminders count down between points.
	ticker = setInterval(() => {
		if (match && match.status === 'live') renderBoard(board, match);
	}, 1000);
	requestWakeLock();
}

function isUmpire() {
	return Boolean(match && myEmail() && myEmail() === match.umpireEmail
		&& Date.now() <= match.endsAt.getTime() + 3 * 3600000);
}

// The players' emails, which only the umpire edits.
function contactsRef(matchId) {
	return doc(db, 'scoreMatches', matchId, 'people', 'contacts');
}

function watchContacts(matchId, id) {
	stopContacts = onSnapshot(contactsRef(matchId), (snapshot) => {
		if (id !== session) return;
		contacts = snapshot.exists() ? snapshot.data() : { emailsA: [], emailsB: [] };
		for (const [side, setupField, settingsField] of [['A', '#side-a-emails', '#settings-a-emails'], ['B', '#side-b-emails', '#settings-b-emails']]) {
			const text = (contacts[`emails${side}`] || []).join(', ');
			for (const field of [$(setupField), $(settingsField)]) if (document.activeElement !== field) field.value = text;
		}
	}, (error) => console.info('Player emails unavailable', error));
}

function checkedValues(name) {
	return [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
}

function setChecked(name, values) {
	for (const input of document.querySelectorAll(`input[name="${name}"]`)) input.checked = values.includes(input.value);
}

// Show the players' names wherever a form says "Player 1" or "Player 2".
function labelSides(form, nameA, nameB) {
	for (const span of form.querySelectorAll('[data-side-name]')) {
		span.textContent = (span.dataset.sideName === 'A' ? nameA : nameB) || (span.dataset.sideName === 'A' ? 'Player 1' : 'Player 2');
	}
}

// Reads and checks the people part of a form: player emails, who gets the result and privacy.
function peopleValues({ emailsA, emailsB, emailTo, isPrivate, nameA, nameB }) {
	const a = parseEmails($(emailsA).value);
	const b = parseEmails($(emailsB).value);
	const problem = emailProblem(a, nameA || 'Player 1') || emailProblem(b, nameB || 'Player 2');
	const picked = checkedValues(emailTo);
	const missing = picked.includes('A') && !a.emails.length ? nameA || 'Player 1' : picked.includes('B') && !b.emails.length ? nameB || 'Player 2' : '';
	return {
		problem: problem || (missing ? `Add ${missing}’s email to send them the result, or untick them.` : ''),
		contacts: { emailsA: a.emails, emailsB: b.emails },
		emailTo: picked,
		private: $(isPrivate).checked,
	};
}

// Saves match changes and the players' emails together.
async function saveMatchAndContacts(changes, people) {
	const batch = writeBatch(db);
	batch.update(doc(db, 'scoreMatches', match.id), { ...changes, private: people.private, emailTo: people.emailTo, updatedAt: serverTimestamp() });
	const before = contacts || { emailsA: [], emailsB: [] };
	const changed = ['emailsA', 'emailsB'].some((key) => (before[key] || []).join() !== people.contacts[key].join());
	if (changed) batch.set(contactsRef(match.id), { ...people.contacts, updatedAt: serverTimestamp() });
	await batch.commit();
}

// Asks the backend to email the result (about 10 minutes later) to whoever the umpire picked.
async function queueResult(target) {
	if (!target?.emailTo?.length) return;
	try {
		await requestBackend(currentUser, 'queueMatchResult', { matchId: target.id });
	} catch (error) {
		showBackendError(padMessage, error, 'Couldn’t schedule the result email. Open Match settings and save to try again.');
	}
}

function renderMatch() {
	if (!match) return;
	const score = renderBoard(board, match);
	document.title = `${sideName(match, 'A')} vs ${sideName(match, 'B')} · Scorekeeper`;
	const umpire = isUmpire();
	setupCard.hidden = !umpire || match.status !== 'scheduled';
	pad.hidden = !umpire || match.status === 'scheduled';
	namesCard.hidden = !umpire || match.status === 'scheduled';
	ownerCard.hidden = !role.owner;
	if (umpire && match.status !== 'scheduled') {
		const finished = match.status === 'finished';
		pointA.textContent = `Point\n${sideName(match, 'A')}`;
		pointB.textContent = `Point\n${sideName(match, 'B')}`;
		pointA.disabled = finished || busy;
		pointB.disabled = finished || busy;
		undoButton.disabled = match.pointCount === 0 || busy;
		endButton.textContent = finished && !score.winner ? 'Resume match' : 'End match';
		endButton.hidden = Boolean(score.winner);
		timerClear.hidden = !(match.timer?.endsAt && match.timer.endsAt.getTime() > Date.now());
		if (!namesForm.contains(document.activeElement)) {
			$('#rename-a').value = match.sideA;
			$('#rename-b').value = match.sideB;
			$('#settings-private').checked = match.private === true;
			setChecked('settings-email-to', match.emailTo);
			setChecked('settings-first-server', [match.firstServer]);
			labelSides(namesForm, match.sideA, match.sideB);
		}
		$('#settings-server').hidden = match.pointCount > 0;
	}
	if (role.owner && !ownerForm.contains(document.activeElement)) {
		$('#owner-umpire').value = match.umpireEmail;
		$('#owner-hours').value = String(match.hours);
	}
}

function fillSetup() {
	$('#side-a').value = match.sideA;
	$('#side-b').value = match.sideB;
	$('#match-format').value = match.format;
	$('#match-no-ad').checked = match.noAd;
	$('#match-balls').value = match.balls;
	document.querySelector(`input[name="first-server"][value="${match.firstServer}"]`).checked = true;
	$('#match-private').checked = match.private === true;
	setChecked('email-to', match.emailTo);
	labelServers();
}

function labelServers() {
	labelSides(setupForm, $('#side-a').value.trim(), $('#side-b').value.trim());
	$('#first-a').textContent = $('#side-a').value.trim() || 'Player 1';
	$('#first-b').textContent = $('#side-b').value.trim() || 'Player 2';
}

$('#side-a').addEventListener('input', labelServers);
$('#side-b').addEventListener('input', labelServers);
$('#rename-a').addEventListener('input', () => labelSides(namesForm, $('#rename-a').value.trim(), $('#rename-b').value.trim()));
$('#rename-b').addEventListener('input', () => labelSides(namesForm, $('#rename-a').value.trim(), $('#rename-b').value.trim()));

function setupValues() {
	return {
		sideA: $('#side-a').value.trim().slice(0, 40),
		sideB: $('#side-b').value.trim().slice(0, 40),
		format: $('#match-format').value,
		noAd: $('#match-no-ad').checked,
		balls: $('#match-balls').value,
		firstServer: document.querySelector('input[name="first-server"]:checked').value,
	};
}

async function saveSetup(start) {
	const values = setupValues();
	if (start && (!values.sideA || !values.sideB)) {
		setMessage(setupMessage, 'Enter both players or teams first.', 'error');
		return;
	}
	const people = peopleValues({
		emailsA: '#side-a-emails', emailsB: '#side-b-emails', emailTo: 'email-to', isPrivate: '#match-private', nameA: values.sideA, nameB: values.sideB,
	});
	if (people.problem) {
		setMessage(setupMessage, people.problem, 'error');
		return;
	}
	const opensAt = match.startsAt.getTime() - 3600000;
	if (start && Date.now() < opensAt) {
		setMessage(setupMessage, `You can start the match from ${hourLabel((match.startHour + 23) % 24)} (an hour before the court time). Save the setup for now.`, 'error');
		return;
	}
	if (start) Object.assign(values, { status: 'live', startedAt: serverTimestamp() });
	setMessage(setupMessage, start ? 'Starting…' : 'Saving…');
	try {
		await saveMatchAndContacts(values, people);
		setMessage(setupMessage, start ? '' : 'Saved.', start ? '' : 'success');
	} catch (error) {
		showError(setupMessage, error, 'Couldn’t save the match. Please try again.');
	}
}

setupForm.addEventListener('submit', (event) => {
	event.preventDefault();
	saveSetup(true);
});
$('#save-setup-button').addEventListener('click', () => saveSetup(false));

$('#release-button').addEventListener('click', async () => {
	if (!window.confirm('Give back this court? Anyone can then claim the time.')) return;
	setMessage(setupMessage, 'Giving back…');
	try {
		await requestBackend(currentUser, 'releaseCourt', { matchId: match.id });
		go(null);
	} catch (error) {
		showBackendError(setupMessage, error, 'Couldn’t give back the court. Please try again.');
	}
});

namesForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const sideA = $('#rename-a').value.trim().slice(0, 40);
	const sideB = $('#rename-b').value.trim().slice(0, 40);
	if (!sideA || !sideB) {
		setMessage(settingsMessage, 'Enter both players or teams.', 'error');
		return;
	}
	const people = peopleValues({
		emailsA: '#settings-a-emails', emailsB: '#settings-b-emails', emailTo: 'settings-email-to', isPrivate: '#settings-private', nameA: sideA, nameB: sideB,
	});
	if (people.problem) {
		setMessage(settingsMessage, people.problem, 'error');
		return;
	}
	const changes = { sideA, sideB };
	const server = checkedValues('settings-first-server')[0];
	if (match.pointCount === 0 && server) changes.firstServer = server;
	setMessage(settingsMessage, 'Saving…');
	try {
		await saveMatchAndContacts(changes, people);
		setMessage(settingsMessage, 'Saved.', 'success');
		// Picked recipients after the match ended: send the result now (about 10 minutes from now).
		if (match.status === 'finished' && people.emailTo.length && !match.resultEmail) queueResult({ id: match.id, emailTo: people.emailTo });
	} catch (error) {
		showError(settingsMessage, error, 'Couldn’t save the settings. Please try again.');
	}
});

// Each point updates the match and adds a point record in one batch; the rules check they agree.
// Resolves true once saved.
function commitPoint(changes, local, pointWrite) {
	const before = match;
	const batch = writeBatch(db);
	batch.update(doc(db, 'scoreMatches', before.id), { ...changes, updatedAt: serverTimestamp() });
	pointWrite(batch);
	// Show the change now, so a quick second tap builds on it.
	match = { ...before, ...local, points: changes.points, pointCount: changes.pointCount, status: changes.status };
	renderMatch();
	setMessage(padMessage, '');
	return batch.commit().then(() => true, (error) => {
		showError(padMessage, error, 'That point wasn’t saved. Check your connection, then try again.');
		return false;
	});
}

function addPoint(side) {
	if (!match || match.status !== 'live') return;
	const points = match.points + side;
	const score = scoreMatch(matchOptions(match), points);
	if (score.played < points.length) return;
	const changes = {
		points,
		pointCount: points.length,
		lastPointAt: serverTimestamp(),
		status: score.winner ? 'finished' : 'live',
	};
	if (score.winner) changes.finishedAt = serverTimestamp();
	if (navigator.vibrate) navigator.vibrate(15);
	const target = match;
	commitPoint(changes, { lastPointAt: new Date() }, (batch) => {
		batch.set(doc(db, 'scoreMatches', match.id, 'points', String(points.length)), {
			n: points.length, winner: side, at: serverTimestamp(), by: myEmail(),
		});
	}).then((saved) => {
		if (saved && score.winner) queueResult(target);
	});
}

pointA.addEventListener('click', () => addPoint('A'));
pointB.addEventListener('click', () => addPoint('B'));

undoButton.addEventListener('click', () => {
	if (!match || match.pointCount === 0) return;
	const count = match.pointCount;
	commitPoint({
		points: match.points.slice(0, -1),
		pointCount: count - 1,
		lastPointAt: null,
		finishedAt: null,
		status: 'live',
	}, { lastPointAt: null }, (batch) => batch.delete(doc(db, 'scoreMatches', match.id, 'points', String(count))));
});

for (const button of pad.querySelectorAll('[data-timer]')) {
	button.addEventListener('click', () => setTimer({
		label: button.dataset.timer,
		endsAt: Timestamp.fromMillis(Date.now() + Number(button.dataset.seconds) * 1000),
	}));
}
timerClear.addEventListener('click', () => setTimer(null));

async function setTimer(timer) {
	try {
		await updateDoc(doc(db, 'scoreMatches', match.id), { timer: timer ?? deleteField(), updatedAt: serverTimestamp() });
	} catch (error) {
		showError(padMessage, error, 'Couldn’t set the timer. Please try again.');
	}
}

endButton.addEventListener('click', async () => {
	const resume = match.status === 'finished';
	if (!resume && !window.confirm('End this match now, for example after a retirement? You can resume it later.')) return;
	try {
		await updateDoc(doc(db, 'scoreMatches', match.id), {
			status: resume ? 'live' : 'finished',
			finishedAt: resume ? null : serverTimestamp(),
			updatedAt: serverTimestamp(),
		});
		if (!resume) queueResult(match);
	} catch (error) {
		showError(padMessage, error, 'Couldn’t update the match. Please try again.');
	}
});

ownerForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	setMessage(ownerMessage, 'Saving…');
	try {
		await requestBackend(currentUser, 'changeCourtClaim', {
			matchId: match.id,
			umpireEmail: $('#owner-umpire').value,
			hours: Number($('#owner-hours').value),
		});
		setMessage(ownerMessage, 'Saved.', 'success');
	} catch (error) {
		showBackendError(ownerMessage, error, 'Couldn’t save the changes. Please try again.');
	}
});

$('#owner-delete').addEventListener('click', async () => {
	if (!window.confirm('Delete this match and every point recorded for it? This frees the court and can’t be undone.')) return;
	setMessage(ownerMessage, 'Deleting…');
	try {
		await requestBackend(currentUser, 'releaseCourt', { matchId: match.id });
		go(null);
	} catch (error) {
		showBackendError(ownerMessage, error, 'Couldn’t delete the match. Please try again.');
	}
});

// Full screen for tablets and TVs; phones without the Fullscreen API get a fixed overlay instead.
function isFull() {
	return Boolean(document.fullscreenElement || document.webkitFullscreenElement || document.body.classList.contains('sk-full'));
}

fullscreenButton.addEventListener('click', async () => {
	try {
		if (isFull()) {
			document.body.classList.remove('sk-full');
			if (document.fullscreenElement) await document.exitFullscreen();
			else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
		} else if (matchView.requestFullscreen) {
			await matchView.requestFullscreen();
		} else if (matchView.webkitRequestFullscreen) {
			matchView.webkitRequestFullscreen();
		} else {
			document.body.classList.add('sk-full');
		}
	} catch (error) {
		console.error('Full screen failed', error);
		document.body.classList.toggle('sk-full');
	}
	updateFullscreenButton();
});

function updateFullscreenButton() {
	fullscreenButton.textContent = isFull() ? 'Exit full screen' : 'Full screen';
}

document.addEventListener('fullscreenchange', updateFullscreenButton);
document.addEventListener('webkitfullscreenchange', updateFullscreenButton);

function setScale(scale) {
	const clamped = Math.min(2.4, Math.max(0.6, Math.round(scale * 100) / 100));
	stage.style.setProperty('--scale', String(clamped));
	localStorage.setItem(SCALE_KEY, String(clamped));
}

setScale(Number(localStorage.getItem(SCALE_KEY)) || 1);
$('#zoom-in').addEventListener('click', () => setScale(Number(stage.style.getPropertyValue('--scale')) + 0.15));
$('#zoom-out').addEventListener('click', () => setScale(Number(stage.style.getPropertyValue('--scale')) - 0.15));

// Keep a tablet or TV screen awake while it shows a match.
async function requestWakeLock() {
	try {
		if (!wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
			wakeLock = await navigator.wakeLock.request('screen');
			wakeLock.addEventListener('release', () => { wakeLock = null; });
		}
	} catch (error) {
		console.info('Screen wake lock unavailable', error);
	}
}

function releaseWakeLock() {
	wakeLock?.release();
	wakeLock = null;
}

document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'visible' && !matchView.hidden) requestWakeLock();
});

$('#back-link').addEventListener('click', (event) => {
	event.preventDefault();
	go(null);
});
window.addEventListener('popstate', route);

function resetView() {
	session += 1;
	stopList?.();
	stopMatch?.();
	stopList = null;
	stopMatch = null;
	stopContacts?.();
	stopContacts = null;
	contacts = null;
	clearInterval(ticker);
	match = null;
	matches = [];
	role = { member: false, owner: false, checked: false };
	claimStatus.hidden = false;
	claimStatus.textContent = 'Checking whether you can umpire…';
	claimForm.hidden = true;
	notMember.hidden = true;
	setMessage(message, '');
}

setupAccount({
	onUserChanged: (user) => {
		resetView();
		currentUser = user;
		if (!user) {
			homeView.hidden = false;
			matchView.hidden = true;
			return;
		}
		listDate.value = today();
		watchDay(listDate.value);
		checkRole(user, session);
		route();
	},
});
