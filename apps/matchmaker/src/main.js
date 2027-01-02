import {
	collection, doc, getFirestore, onSnapshot, orderBy, query, serverTimestamp, where, writeBatch,
} from 'firebase/firestore';
import { setupAccount } from '../../shared/account.js';
import { requestBackend } from '../../shared/backend.js';
import { element, errorMessage, setMessage } from '../../shared/dom.js';
import { app } from '../../shared/firebase.js';
import { renderMembershipRequest } from '../../shared/membership-request.js';
import {
	LEVELS, MATCH_TYPES, MAX_SLOTS, fitsLevel, fitsType, hasContact, hourLabel, dayLabel, levelLabel, lookingForLabel,
	senderLabel, slotChoices, slotLabel, visibleOffers,
} from './offers.js';
import '../../shared/styles.css';
import './matchmaker.css';

const db = getFirestore(app);
const COURT_RESERVE = 'https://app.courtreserve.com';
const MESSAGE_GAP_MS = 3000;

const $ = (selector) => document.querySelector(selector);
const gateCard = $('#gate-card');
const gateForm = $('#gate-form');
const gateAgree = $('#gate-agree');
const gateSubmit = $('#gate-submit');
const gateMessage = $('#gate-message');
const notMember = $('#not-member');
const appView = $('#app-view');
const homeView = $('#home-view');
const chatView = $('#chat-view');
const tabs = [...document.querySelectorAll('.mm-tab')];
const panels = { offers: $('#offers-view'), post: $('#post-view'), mine: $('#mine-view') };
const unreadBadge = $('#unread-badge');
const filterLevel = $('#filter-level');
const filterType = $('#filter-type');
const offerList = $('#offer-list');
const offersEmpty = $('#offers-empty');
const offerForm = $('#offer-form');
const slotRows = $('#slot-rows');
const addSlot = $('#add-slot');
const offerLevel = $('#offer-level');
const offerMin = $('#offer-min');
const offerMax = $('#offer-max');
const ownGender = $('#own-gender');
const offerNote = $('#offer-note');
const offerSubmit = $('#offer-submit');
const offerMessage = $('#offer-message');
const myOffersList = $('#my-offers');
const myOffersEmpty = $('#my-offers-empty');
const myChatsList = $('#my-chats');
const myChatsEmpty = $('#my-chats-empty');
const chatBack = $('#chat-back');
const chatTitle = $('#chat-title');
const chatOffer = $('#chat-offer');
const chatReveal = $('#chat-reveal');
const chatMessages = $('#chat-messages');
const chatForm = $('#chat-form');
const chatInput = $('#chat-input');
const chatSend = $('#chat-send');
const chatMessage = $('#chat-message');
const releaseButton = $('#release-button');
const closeChatButton = $('#close-chat-button');
const reportForm = $('#report-form');
const reportReason = $('#report-reason');
const reportMessage = $('#report-message');
const clubCard = $('#club-card');
const suspendForm = $('#suspend-form');
const suspendEmail = $('#suspend-email');
const suspendMessage = $('#suspend-message');
const suspendedList = $('#suspended-list');

let currentUser = null;
// Bumped on every sign-in change, so late results from an earlier user are ignored.
let session = 0;
let stops = [];
let threadStops = new Map();
let myOfferStops = new Map();
let stopMessages = null;
let offers = [];
const myOffers = new Map();
const access = new Map();
const threads = new Map();
let chat = null;
let lastSentAt = 0;
let busy = false;
let clock = null;

const agreedKey = (uid) => `mm-agreed:${uid}`;
const seenKey = (threadId) => `mm-seen:${threadId}`;
const millis = (value) => (value?.toMillis ? value.toMillis() : value instanceof Date ? value.getTime() : 0);
const toDate = (value) => (value?.toDate ? value.toDate() : value instanceof Date ? value : null);

function readOffer(snapshot) {
	const data = snapshot.data({ serverTimestamps: 'estimate' });
	return {
		...data,
		id: snapshot.id,
		slots: (data.slots || []).map(toDate).filter(Boolean),
		lastSlotAt: toDate(data.lastSlotAt),
	};
}

function readThread(snapshot) {
	const data = snapshot.data({ serverTimestamps: 'estimate' });
	return { ...data, id: snapshot.id, endsAt: toDate(data.endsAt), lastMessageAt: toDate(data.lastMessageAt) };
}

function button(text, className, onClick) {
	const node = element('button', `button ${className}`, text);
	node.type = 'button';
	node.addEventListener('click', onClick);
	return node;
}

function option(value, text) {
	const node = element('option', '', text);
	node.value = String(value);
	return node;
}

function stopAll() {
	for (const stop of stops) stop();
	for (const stop of threadStops.values()) stop();
	for (const stop of myOfferStops.values()) stop();
	stopMessages?.();
	stops = [];
	threadStops = new Map();
	myOfferStops = new Map();
	stopMessages = null;
	offers = [];
	myOffers.clear();
	access.clear();
	threads.clear();
	chat = null;
	clearInterval(clock);
	clock = null;
}

// Signing in: the rules and steps come first; once agreed (remembered on this device), join checks the
// members group each visit and opens the app.
function onUserChanged(user) {
	session += 1;
	stopAll();
	currentUser = user;
	appView.hidden = true;
	clubCard.hidden = true;
	notMember.hidden = true;
	gateCard.hidden = !user;
	gateForm.hidden = false;
	gateSubmit.disabled = false;
	setMessage(gateMessage, '');
	if (!user) return;
	gateAgree.checked = localStorage.getItem(agreedKey(user.uid)) === 'yes';
	if (gateAgree.checked) join();
}

gateForm.addEventListener('submit', (event) => {
	event.preventDefault();
	if (!gateAgree.checked) {
		setMessage(gateMessage, 'Tick the box to agree to the rules first.', 'error');
		return;
	}
	join();
});

async function join() {
	const id = session;
	const user = currentUser;
	if (!user) return;
	if (!user.emailVerified) {
		setMessage(gateMessage, 'Verify your email first: check your inbox for the link, then reload this page.', 'error');
		return;
	}
	gateSubmit.disabled = true;
	setMessage(gateMessage, 'Checking your membership…');
	try {
		const result = await requestBackend(user, 'joinMatchmaker', { agree: true });
		if (id !== session) return;
		if (!result.member) {
			gateForm.hidden = true;
			renderMembershipRequest(notMember, {
				user,
				app: 'matchmaker',
				reason: 'it can’t use the Matchmaker.',
				onMember: () => {
					if (id !== session) return;
					notMember.hidden = true;
					gateForm.hidden = false;
					join();
				},
			});
			notMember.hidden = false;
			return;
		}
		localStorage.setItem(agreedKey(user.uid), 'yes');
		setMessage(gateMessage, '');
		gateCard.hidden = true;
		appView.hidden = false;
		clubCard.hidden = !result.owner;
		if (result.owner) renderSuspensions(result.suspensions || []);
		startListening(user, id);
		route();
	} catch (error) {
		if (id !== session) return;
		setMessage(gateMessage, errorMessage(error, 'Couldn’t open the Matchmaker. Reload the page to try again.'), 'error');
		gateSubmit.disabled = false;
	}
}

function listenError(error) {
	console.error('Matchmaker listener failed', error);
	setMessage($('#message'), 'Lost the connection to the Matchmaker. Reload the page to continue.', 'error');
}

function startListening(user, id) {
	const live = (callback) => (...args) => {
		if (id === session) callback(...args);
	};
	stops.push(onSnapshot(query(collection(db, 'mmOffers'), where('status', '==', 'open')), live((snapshot) => {
		offers = snapshot.docs.map(readOffer);
		renderOffers();
	}), listenError));

	stops.push(onSnapshot(query(collection(db, 'mmMyOffers'), where('uid', '==', user.uid)), live((snapshot) => {
		const ids = new Set(snapshot.docs.map((item) => item.data().offerId));
		for (const [offerId, stop] of myOfferStops) {
			if (!ids.has(offerId)) {
				stop();
				myOfferStops.delete(offerId);
				myOffers.delete(offerId);
			}
		}
		for (const offerId of ids) {
			if (myOfferStops.has(offerId)) continue;
			myOfferStops.set(offerId, onSnapshot(doc(db, 'mmOffers', offerId), live((offerSnapshot) => {
				if (offerSnapshot.exists()) myOffers.set(offerId, readOffer(offerSnapshot));
				else myOffers.delete(offerId);
				renderOffers();
				renderMine();
			}), listenError));
		}
		renderMine();
	}), listenError));

	stops.push(onSnapshot(query(collection(db, 'mmAccess'), where('uid', '==', user.uid)), live((snapshot) => {
		const seen = new Set();
		for (const item of snapshot.docs) {
			const data = item.data();
			seen.add(data.threadId);
			access.set(data.threadId, { ...data, lastSentAt: toDate(data.lastSentAt) });
			if (threadStops.has(data.threadId)) continue;
			threadStops.set(data.threadId, onSnapshot(doc(db, 'mmThreads', data.threadId), live((threadSnapshot) => {
				if (threadSnapshot.exists()) threads.set(data.threadId, readThread(threadSnapshot));
				else threads.delete(data.threadId);
				renderMine();
				renderOffers();
				if (chat?.threadId === data.threadId) renderChat();
			}), (error) => console.warn('Chat listener failed', data.threadId, error)));
		}
		for (const [threadId, stop] of threadStops) {
			if (seen.has(threadId)) continue;
			stop();
			threadStops.delete(threadId);
			threads.delete(threadId);
			access.delete(threadId);
		}
		renderMine();
		if (chat) openChat(chat.threadId);
	}), listenError));

	// Offers and chats expire on the hour; refresh the lists every minute.
	clock = setInterval(() => {
		if (id !== session) return;
		renderOffers();
		renderMine();
		if (chat) renderChat();
	}, 60000);
}

// Routing: ?thread=ID opens a chat; otherwise the tabs.
function route() {
	const threadId = new URLSearchParams(location.search).get('thread');
	if (threadId && /^[A-Za-z0-9]{1,40}$/.test(threadId)) {
		homeView.hidden = true;
		chatView.hidden = false;
		openChat(threadId);
	} else {
		closeChat();
		homeView.hidden = false;
		chatView.hidden = true;
	}
	window.scrollTo(0, 0);
}

function go(threadId) {
	history.pushState(null, '', threadId ? `?thread=${threadId}` : location.pathname);
	route();
}

window.addEventListener('popstate', () => {
	if (!appView.hidden) route();
});

chatBack.addEventListener('click', (event) => {
	event.preventDefault();
	go(null);
});

function showTab(name) {
	for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === name));
	for (const [key, panel] of Object.entries(panels)) panel.hidden = key !== name;
	if (name === 'post') renderSlotChoices();
}

for (const tab of tabs) tab.addEventListener('click', () => showTab(tab.dataset.view));

// Browsing offers.
for (const level of LEVELS) filterLevel.append(option(level, `My level: ${levelLabel(level)}`));
filterLevel.addEventListener('change', renderOffers);
filterType.addEventListener('change', renderOffers);

function offerDetails(offer) {
	const wrap = element('div', 'mm-offer-body');
	const times = element('ul', 'mm-slots');
	for (const slot of offer.slots) times.append(element('li', '', slotLabel(slot)));
	const facts = element('p', 'small');
	facts.append(
		element('strong', '', MATCH_TYPES[offer.matchType] || 'Tennis'),
		` · plays at ${levelLabel(offer.level)} · wants ${levelLabel(offer.wantMin)}–${levelLabel(offer.wantMax)} · looking for: ${lookingForLabel(offer)}`,
	);
	wrap.append(times, facts);
	if (offer.note) wrap.append(element('p', 'mm-note', `“${offer.note}”`));
	return wrap;
}

function myThreadFor(offerId) {
	for (const [threadId, item] of access) {
		if (item.offerId === offerId && item.role === 'B') return threadId;
	}
	return '';
}

function renderOffers() {
	const now = new Date();
	const level = Number(filterLevel.value) || 0;
	const shown = visibleOffers(offers, now).filter((offer) => fitsLevel(offer, level) && fitsType(offer, filterType.value));
	offerList.replaceChildren(...shown.map((offer) => {
		const item = element('li', 'mm-item');
		const head = element('div', 'mm-item-head');
		head.append(element('h3', '', offer.alias));
		const threadId = myThreadFor(offer.id);
		if (myOffers.has(offer.id)) head.append(element('span', 'badge badge-assigned', 'Your offer'));
		else if (threadId) head.append(button('Open chat', 'button-secondary', () => go(threadId)));
		else head.append(button('Chat', 'button-primary', (event) => startChat(offer, event.currentTarget)));
		item.append(head, offerDetails(offer));
		return item;
	}));
	offersEmpty.hidden = shown.length > 0;
}

async function startChat(offer, node) {
	if (busy) return;
	let genderConfirmed = false;
	if (offer.lookingFor !== 'any') {
		genderConfirmed = window.confirm(`This offer is looking for a ${offer.lookingFor} player. Start the chat only if that’s you.\n\nAre you a ${offer.lookingFor} player?`);
		if (!genderConfirmed) return;
	}
	busy = true;
	node.disabled = true;
	setMessage($('#message'), 'Starting a chat…');
	try {
		const result = await requestBackend(currentUser, 'mmStartChat', { offerId: offer.id, genderConfirmed });
		setMessage($('#message'), '');
		go(result.threadId);
	} catch (error) {
		setMessage($('#message'), errorMessage(error, 'Couldn’t start the chat. Please try again.'), 'error');
		node.disabled = false;
	} finally {
		busy = false;
	}
}

// Posting an offer: up to 5 day and hour rows.
function fillLevels(select, value) {
	select.replaceChildren(...LEVELS.map((level) => option(level, levelLabel(level))));
	select.value = String(value);
}
fillLevels(offerLevel, 3);
fillLevels(offerMin, 2.5);
fillLevels(offerMax, 3.5);

function slotRow() {
	const row = element('div', 'mm-slot-row');
	const day = element('select');
	const hour = element('select');
	day.setAttribute('aria-label', 'Day');
	hour.setAttribute('aria-label', 'Start time');
	const remove = button('Remove', 'button-ghost', () => {
		row.remove();
		updateSlotButtons();
	});
	day.addEventListener('change', () => fillHours(row));
	row.append(day, hour, remove);
	return row;
}

function fillHours(row, choices = slotChoices()) {
	const [day, hour] = row.querySelectorAll('select');
	const previous = hour.value;
	const picked = choices.find((choice) => choice.date === day.value) || choices[0];
	hour.replaceChildren(...(picked?.hours || []).map((value) => option(value, hourLabel(value))));
	if ([...hour.options].some((item) => item.value === previous)) hour.value = previous;
}

// The choices move with the clock, so refresh them whenever the form is shown.
function renderSlotChoices() {
	const choices = slotChoices();
	if (!slotRows.children.length) slotRows.append(slotRow());
	for (const row of slotRows.children) {
		const [day] = row.querySelectorAll('select');
		const previous = day.value;
		day.replaceChildren(...choices.map((choice) => option(choice.date, dayLabel(choice.date))));
		if (choices.some((choice) => choice.date === previous)) day.value = previous;
		fillHours(row, choices);
	}
	updateSlotButtons();
}

function updateSlotButtons() {
	const rows = [...slotRows.children];
	for (const row of rows) row.querySelector('button').hidden = rows.length === 1;
	addSlot.hidden = rows.length >= MAX_SLOTS;
}

addSlot.addEventListener('click', () => {
	if (slotRows.children.length >= MAX_SLOTS) return;
	slotRows.append(slotRow());
	renderSlotChoices();
});

offerForm.addEventListener('change', (event) => {
	if (event.target.name === 'looking-for') ownGender.hidden = event.target.value === 'any';
});

const checked = (name) => offerForm.querySelector(`input[name="${name}"]:checked`)?.value || '';

offerForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	if (busy) return;
	const slots = [...slotRows.children].map((row) => {
		const [day, hour] = row.querySelectorAll('select');
		return { date: day.value, hour: Number(hour.value) };
	}).filter((slot) => slot.date && Number.isInteger(slot.hour));
	const lookingFor = checked('looking-for');
	const data = {
		slots,
		level: Number(offerLevel.value),
		wantMin: Number(offerMin.value),
		wantMax: Number(offerMax.value),
		matchType: checked('match-type'),
		lookingFor,
		gender: lookingFor === 'any' ? '' : checked('own-gender'),
		note: offerNote.value.trim(),
	};
	let problem = '';
	if (!slots.length) problem = 'There are no start times left in the next 73 hours. Try again later.';
	else if (new Set(slots.map((slot) => `${slot.date} ${slot.hour}`)).size !== slots.length) problem = 'Pick each time only once.';
	else if (data.wantMin > data.wantMax) problem = 'The lowest level you want can’t be above the highest.';
	else if (lookingFor !== 'any' && !data.gender) problem = 'When you look for a female or male player, say your own gender too.';
	else if (hasContact(data.note)) problem = 'Leave emails, phone numbers and links out of the note; they’re shared when you both release.';
	if (problem) {
		setMessage(offerMessage, problem, 'error');
		return;
	}
	busy = true;
	offerSubmit.disabled = true;
	setMessage(offerMessage, 'Posting…');
	try {
		const result = await requestBackend(currentUser, 'mmCreateOffer', data);
		offerNote.value = '';
		slotRows.replaceChildren();
		setMessage(offerMessage, '');
		showTab('mine');
		setMessage($('#message'), `Posted. Others see you as ${result.alias}; we’ll email you when someone starts a chat.`, 'success');
	} catch (error) {
		setMessage(offerMessage, errorMessage(error, 'Couldn’t post the offer. Please try again.'), 'error');
	} finally {
		busy = false;
		offerSubmit.disabled = false;
	}
});

// My offers and chats.
function isUnread(thread) {
	const mine = access.get(thread.id);
	if (!mine || !thread.lastMessageAt || thread.lastFrom === mine.role) return false;
	return millis(thread.lastMessageAt) > Number(localStorage.getItem(seenKey(thread.id)) || 0);
}

function chatStatus(thread, role) {
	const other = role === 'A' ? 'B' : 'A';
	if (thread.revealed) return ['Released', 'badge-completed'];
	if (thread.status !== 'open') return ['Closed', 'badge-cancelled'];
	if (thread.endsAt && thread.endsAt <= new Date()) return ['Ended', 'badge-cancelled'];
	if (thread[`released${other}`]) return ['They released', 'badge-open'];
	if (thread[`released${role}`]) return ['You released', 'badge-started'];
	return ['', ''];
}

function chatLink(thread, role) {
	const other = role === 'A' ? 'B' : 'A';
	const item = element('li', 'mm-chat-link');
	const link = element('a', '', thread.revealed?.[other]?.name || thread[`alias${other}`] || 'Chat');
	link.href = `?thread=${thread.id}`;
	link.addEventListener('click', (event) => {
		event.preventDefault();
		go(thread.id);
	});
	item.append(link);
	const [label, tone] = chatStatus(thread, role);
	if (label) item.append(element('span', `badge ${tone}`, label));
	if (isUnread(thread)) item.append(element('span', 'mm-dot', 'New'));
	return item;
}

function threadsFor(role, offerId) {
	return [...threads.values()]
		.filter((thread) => access.get(thread.id)?.role === role && (!offerId || thread.offerId === offerId))
		.sort((a, b) => millis(b.lastMessageAt || b.createdAt) - millis(a.lastMessageAt || a.createdAt));
}

function renderMine() {
	const now = new Date();
	const mine = [...myOffers.values()].sort((a, b) => b.lastSlotAt - a.lastSlotAt);
	myOffersList.replaceChildren(...mine.map((offer) => {
		const item = element('li', 'mm-item');
		const head = element('div', 'mm-item-head');
		const ended = offer.lastSlotAt <= now;
		const status = offer.status !== 'open' ? offer.status : ended ? 'ended' : 'open';
		const tone = { open: 'badge-open', matched: 'badge-completed' }[status] || 'badge-cancelled';
		head.append(element('h3', '', offer.alias), element('span', `badge ${tone}`, status[0].toUpperCase() + status.slice(1)));
		item.append(head, offerDetails(offer));
		const chats = threadsFor('A', offer.id);
		if (chats.length) {
			const list = element('ul', 'mm-chat-links');
			list.append(...chats.map((thread) => chatLink(thread, 'A')));
			item.append(element('p', 'small', 'Chats:'), list);
		} else if (status === 'open') {
			item.append(element('p', 'muted small', 'No chats yet. We’ll email you when someone starts one.'));
		}
		if (status === 'open') {
			const actions = element('div', 'mm-actions');
			actions.append(
				button('Mark as matched', 'button-secondary', () => closeOffer(offer, 'matched')),
				button('Close offer', 'button-ghost', () => closeOffer(offer, 'closed')),
			);
			item.append(actions);
		}
		return item;
	}));
	myOffersEmpty.hidden = mine.length > 0;
	const started = threadsFor('B');
	myChatsList.replaceChildren(...started.map((thread) => chatLink(thread, 'B')));
	myChatsEmpty.hidden = started.length > 0;
	const unread = [...threads.values()].filter(isUnread).length;
	unreadBadge.hidden = !unread;
	unreadBadge.textContent = String(unread);
}

async function closeOffer(offer, status) {
	const question = status === 'matched'
		? `Mark ${offer.alias} as matched? It leaves the offers list; your chats stay open.`
		: `Close ${offer.alias}? It leaves the offers list; your chats stay open.`;
	if (busy || !window.confirm(question)) return;
	busy = true;
	try {
		await requestBackend(currentUser, 'mmCloseOffer', { offerId: offer.id, status });
	} catch (error) {
		setMessage($('#message'), errorMessage(error, 'Couldn’t update the offer. Please try again.'), 'error');
	} finally {
		busy = false;
	}
}

// One chat.
function closeChat() {
	stopMessages?.();
	stopMessages = null;
	chat = null;
}

function openChat(threadId) {
	if (chat?.threadId === threadId && stopMessages) {
		renderChat();
		return;
	}
	closeChat();
	chat = { threadId, messages: [] };
	setMessage(chatMessage, '');
	setMessage(reportMessage, '');
	reportForm.closest('details').open = false;
	if (!access.has(threadId)) {
		renderChat();
		return;
	}
	const id = session;
	stopMessages = onSnapshot(query(collection(db, 'mmThreads', threadId, 'messages'), orderBy('at')), (snapshot) => {
		if (id !== session || chat?.threadId !== threadId) return;
		chat.messages = snapshot.docs.map((item) => {
			const data = item.data({ serverTimestamps: 'estimate' });
			return { ...data, id: item.id, at: toDate(data.at) };
		});
		renderChat();
	}, (error) => {
		console.error('Messages listener failed', error);
		setMessage(chatMessage, 'Couldn’t load the messages. Reload the page to try again.', 'error');
	});
	renderChat();
}

function renderChat() {
	if (!chat) return;
	const mine = access.get(chat.threadId);
	const thread = threads.get(chat.threadId);
	if (!mine || !thread) {
		chatTitle.textContent = 'Chat';
		chatOffer.textContent = stops.length ? 'Loading… If this chat has ended, it may have been deleted.' : '';
		chatReveal.replaceChildren();
		chatMessages.replaceChildren();
		for (const node of [chatForm, releaseButton, closeChatButton, reportForm.closest('details')]) node.hidden = true;
		return;
	}
	const role = mine.role;
	const other = role === 'A' ? 'B' : 'A';
	const otherName = thread.revealed?.[other]?.name || thread[`alias${other}`];
	const ended = thread.endsAt && thread.endsAt <= new Date();
	const open = thread.status === 'open' && !ended;
	chatTitle.textContent = `Chat with ${otherName}`;
	chatOffer.textContent = role === 'A'
		? `About your offer ${thread.aliasA}. You appear as ${thread.aliasA}.`
		: `About ${thread.aliasA}’s offer. You appear as ${thread.aliasB}.`;
	if (thread.endsAt) chatOffer.textContent += ` Messages until ${slotLabel(thread.endsAt)}.`;

	chatReveal.replaceChildren(...revealNotes(thread, role, other, open, ended));
	chatMessages.replaceChildren(...chat.messages.map((message) => {
		const item = element('li', `mm-bubble ${message.from === role ? 'mm-bubble-mine' : ''}`);
		const meta = element('p', 'mm-meta', `${senderLabel(message, thread, role)}${message.at ? ` · ${timeLabel(message.at)}` : ''}`);
		item.append(meta, element('p', 'mm-text', message.text));
		return item;
	}));
	if (!chat.messages.length) chatMessages.append(element('li', 'muted small mm-empty', 'No messages yet. Say hello and suggest a time.'));
	chatMessages.lastElementChild?.scrollIntoView({ block: 'nearest' });

	chatForm.hidden = !open;
	releaseButton.hidden = !open || thread[`released${role}`];
	closeChatButton.hidden = thread.status !== 'open';
	reportForm.closest('details').hidden = false;
	if (thread.lastMessageAt) localStorage.setItem(seenKey(thread.id), String(millis(thread.lastMessageAt)));
	renderMine();
}

function timeLabel(date) {
	return new Intl.DateTimeFormat('en-CA', {
		timeZone: 'America/Toronto', weekday: 'short', hour: 'numeric', minute: '2-digit',
	}).format(date);
}

function revealNotes(thread, role, other, open, ended) {
	const notes = [];
	if (thread.revealed) {
		const them = thread.revealed[other];
		const box = element('div', 'mm-match');
		const email = element('a', '', them.email);
		email.href = `mailto:${them.email}`;
		const book = element('a', 'button button-primary', 'Book a court on CourtReserve');
		book.href = COURT_RESERVE;
		book.target = '_blank';
		book.rel = 'noopener';
		const line = element('p');
		line.append(element('strong', '', them.name), ' · ', email);
		box.append(element('p', 'mm-match-title', 'It’s a match! You both released.'), line, book);
		notes.push(box);
	} else if (thread.status !== 'open') {
		notes.push(element('p', 'warning-note', `This chat was closed by ${thread.closedBy === role ? 'you' : thread[`alias${other}`]}.`));
	} else if (ended) {
		notes.push(element('p', 'warning-note', 'This chat ended with the offer’s last time. It will be deleted in a few days.'));
	} else if (thread[`released${role}`]) {
		notes.push(element('p', 'mm-hint', `You pressed Release. When ${thread[`alias${other}`]} releases too, you’ll both see each other’s name and email.`));
	} else if (thread[`released${other}`]) {
		notes.push(element('p', 'mm-hint mm-hint-strong', `${thread[`alias${other}`]} pressed Release. Press Release too if you’d like to play; you’ll both see each other’s name and email.`));
	} else {
		notes.push(element('p', 'mm-hint', 'Names and emails stay hidden, and contact details are blocked, until you both press Release.'));
	}
	if (open && thread.lookingFor !== 'any' && role === 'A') {
		notes.push(element('p', 'muted small', `They confirmed they’re a ${thread.lookingFor} player, as your offer asked.`));
	}
	return notes;
}

chatForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const threadId = chat?.threadId;
	const mine = access.get(threadId);
	const thread = threads.get(threadId);
	const text = chatInput.value.trim();
	if (!mine || !thread || !text) return;
	if (text.length > 500) {
		setMessage(chatMessage, 'Keep messages to 500 characters.', 'error');
		return;
	}
	if (!thread.revealed && hasContact(text)) {
		setMessage(chatMessage, 'Emails, phone numbers and links are blocked until you both press Release.', 'error');
		return;
	}
	const wait = lastSentAt + MESSAGE_GAP_MS - Date.now();
	if (wait > 0) {
		setMessage(chatMessage, 'Give it a few seconds between messages.', 'error');
		return;
	}
	chatSend.disabled = true;
	try {
		const threadRef = doc(db, 'mmThreads', threadId);
		const batch = writeBatch(db);
		batch.set(doc(collection(threadRef, 'messages')), { from: mine.role, text, at: serverTimestamp() });
		batch.update(doc(db, 'mmAccess', `${currentUser.uid}_${threadId}`), { lastSentAt: serverTimestamp() });
		batch.update(threadRef, { lastMessageAt: serverTimestamp(), lastFrom: mine.role });
		lastSentAt = Date.now();
		chatInput.value = '';
		setMessage(chatMessage, '');
		await batch.commit();
	} catch (error) {
		console.error('Send failed', error);
		if (!chatInput.value) chatInput.value = text;
		setMessage(chatMessage, 'Couldn’t send. Wait a few seconds and try again; contact details are blocked until you both release.', 'error');
	} finally {
		chatSend.disabled = false;
	}
});

chatInput.addEventListener('keydown', (event) => {
	if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
		event.preventDefault();
		chatForm.requestSubmit();
	}
});

releaseButton.addEventListener('click', async () => {
	const thread = threads.get(chat?.threadId);
	if (!thread || busy) return;
	if (!currentUser.displayName?.trim()) {
		setMessage(chatMessage, 'Set your display name at the bottom of the page first; the other player sees it when you both release.', 'error');
		return;
	}
	const other = access.get(thread.id).role === 'A' ? 'B' : 'A';
	if (!window.confirm(`Release? When ${thread[`alias${other}`]} releases too, you’ll both see each other’s name (${currentUser.displayName}) and email. This can’t be undone.`)) return;
	busy = true;
	releaseButton.disabled = true;
	try {
		const result = await requestBackend(currentUser, 'mmRelease', { threadId: thread.id });
		setMessage(chatMessage, result.revealed ? 'It’s a match! We emailed you both.' : 'Released. We let them know.', 'success');
	} catch (error) {
		setMessage(chatMessage, errorMessage(error, 'Couldn’t release. Please try again.'), 'error');
	} finally {
		busy = false;
		releaseButton.disabled = false;
	}
});

closeChatButton.addEventListener('click', async () => {
	const threadId = chat?.threadId;
	if (!threadId || busy || !window.confirm('Close this chat? Neither of you can send more messages.')) return;
	busy = true;
	try {
		await requestBackend(currentUser, 'mmCloseChat', { threadId });
	} catch (error) {
		setMessage(chatMessage, errorMessage(error, 'Couldn’t close the chat. Please try again.'), 'error');
	} finally {
		busy = false;
	}
});

reportForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const threadId = chat?.threadId;
	const reason = reportReason.value.trim();
	if (!threadId || busy) return;
	if (!reason) {
		setMessage(reportMessage, 'Tell the club what happened.', 'error');
		return;
	}
	busy = true;
	setMessage(reportMessage, 'Sending…');
	try {
		await requestBackend(currentUser, 'mmReport', { threadId, reason });
		reportReason.value = '';
		setMessage(reportMessage, 'Report sent. The club will look into it. Thank you.', 'success');
	} catch (error) {
		setMessage(reportMessage, errorMessage(error, 'Couldn’t send the report. Please try again.'), 'error');
	} finally {
		busy = false;
	}
});

// Club controls.
function renderSuspensions(emails) {
	suspendedList.replaceChildren(...emails.map((email) => {
		const item = element('li', 'mm-chat-link');
		item.append(element('span', '', email), button('Restore', 'button-ghost', () => suspend(email, true)));
		return item;
	}));
	if (!emails.length) suspendedList.append(element('li', 'muted small', 'Nobody is suspended.'));
}

async function suspend(email, restore) {
	const question = restore ? `Restore Matchmaker access for ${email}?` : `Suspend ${email} from the Matchmaker and close their open offers?`;
	if (busy || !window.confirm(question)) return;
	busy = true;
	setMessage(suspendMessage, restore ? 'Restoring…' : 'Suspending…');
	try {
		const result = await requestBackend(currentUser, 'mmSuspend', { email, restore });
		renderSuspensions(result.suspensions || []);
		if (!restore) suspendEmail.value = '';
		setMessage(suspendMessage, restore ? `Restored ${email}.` : `Suspended ${email}.`, 'success');
	} catch (error) {
		setMessage(suspendMessage, errorMessage(error, 'Couldn’t update. Please try again.'), 'error');
	} finally {
		busy = false;
	}
}

suspendForm.addEventListener('submit', (event) => {
	event.preventDefault();
	const email = suspendEmail.value.trim();
	if (!email) {
		setMessage(suspendMessage, 'Enter the member’s email.', 'error');
		return;
	}
	suspend(email, false);
});

setupAccount({ onUserChanged });
