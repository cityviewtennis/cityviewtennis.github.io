// Matchmaker (blind box): members post anonymous offers to play and chat under nicknames until both
// sides press Release. Names and emails live only in backend-only documents (mmOwners, mmPeople,
// mmSuspended) until then. Even Firebase user IDs stay hidden, because the Photo Contest shows them
// next to names. Messages go straight to Firestore (see firestore.rules); everything else goes through here.
const MM_WINDOW_HOURS = 73;
const MM_FIRST_HOUR = 7;
const MM_LAST_HOUR = 22;
const MM_MAX_SLOTS = 5;
const MM_LEVELS = [1, 1.5, 2, 2.5, 3, 3.5, 4];
const MM_MATCH_TYPES = ['singles', 'doubles', 'either'];
const MM_LOOKING_FOR = ['any', 'female', 'male'];
const MM_OPEN_OFFERS = 2;
const MM_DAILY_CHATS = 20;
const MM_NOTE_LENGTH = 200;
const MM_MEMBER_HOURS = 24;
const MM_KEEP_DAYS = 7;
const MM_MESSAGE_EMAIL_MS = 3600000;
// Wait this long after a message before emailing about it, so people chatting live aren't emailed.
const MM_MESSAGE_QUIET_MS = 5 * 60000;
const MM_DAILY_REPORTS = 5;
// A function: Shared.gs (APP_URL) loads after this file.
function mmUrl_() {
	return `${APP_URL}/matchmaker/`;
}
// Emails, web links and phone numbers, which stay out of notes and messages until both sides release.
// firestore.rules and matchmaker/src/offers.js use the same pattern.
const MM_CONTACT_PATTERN = /@|https?:\/\/|www[.]|[.](com|ca|net|org)([^a-z]|$)|[0-9][0-9 ().-]{7,}[0-9]/i;
const MM_COLOURS = ['Blue', 'Green', 'Amber', 'Coral', 'Teal', 'Violet', 'Silver', 'Golden', 'Crimson', 'Indigo', 'Olive', 'Scarlet'];
const MM_WORDS = ['Lob', 'Volley', 'Slice', 'Smash', 'Drop Shot', 'Rally', 'Ace', 'Topspin', 'Baseline', 'Deuce', 'Racquet', 'Net Cord'];

function matchmakerActions_() {
	return {
		joinMatchmaker: joinMatchmaker_,
		mmCreateOffer: mmCreateOffer_,
		mmCloseOffer: mmCloseOffer_,
		mmStartChat: mmStartChat_,
		mmRelease: mmRelease_,
		mmCloseChat: mmCloseChat_,
		mmReport: mmReport_,
		mmSuspend: mmSuspend_,
	};
}

function mmApi_(projectId) {
	const database = `projects/${projectId}/databases/(default)`;
	const base = `https://firestore.googleapis.com/v1/${database}/documents`;
	const headers = { Authorization: `Bearer ${ScriptApp.getOAuthToken()}`, 'x-goog-user-project': projectId };
	const fetch = (url, options = {}) => UrlFetchApp.fetch(url, { headers, muteHttpExceptions: true, ...options });
	const name = (path) => `${database}/documents/${path}`;
	const check = (response) => {
		if (response.getResponseCode() >= 300) throw new Error(`${response.getResponseCode()} ${response.getContentText().slice(0, 300)}`);
		return response;
	};
	const toDocument = (document) => ({ id: document.name.split('/').pop(), updateTime: document.updateTime, ...firestoreData_(document.fields) });
	return {
		get(path) {
			const response = fetch(`${base}/${path}`);
			if (response.getResponseCode() === 404) return null;
			return toDocument(JSON.parse(check(response).getContentText()));
		},
		// filters: [field, op, value]; ops are Firestore's, such as EQUAL or LESS_THAN.
		query(collection, filters = [], { parent = '', orderBy = '', limit = 0 } = {}) {
			const where = filters.map(([field, op, value]) => ({ fieldFilter: { field: { fieldPath: field }, op, value: firestoreValueOf_(value) } }));
			const structuredQuery = { from: [{ collectionId: collection }] };
			if (where.length === 1) structuredQuery.where = where[0];
			if (where.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters: where } };
			if (orderBy) structuredQuery.orderBy = [{ field: { fieldPath: orderBy }, direction: 'ASCENDING' }];
			if (limit) structuredQuery.limit = limit;
			const response = check(fetch(`${base}${parent ? `/${parent}` : ''}:runQuery`, {
				method: 'post',
				contentType: 'application/json',
				payload: JSON.stringify({ structuredQuery }),
			}));
			return JSON.parse(response.getContentText() || '[]').filter((result) => result.document).map((result) => toDocument(result.document));
		},
		create: (path, values) => ({ update: { name: name(path), fields: firestoreFields_(values) }, currentDocument: { exists: false } }),
		set: (path, values) => ({ update: { name: name(path), fields: firestoreFields_(values) } }),
		update: (path, values, updateTime) => ({
			update: { name: name(path), fields: firestoreFields_(values) },
			updateMask: { fieldPaths: Object.keys(values) },
			...(updateTime ? { currentDocument: { updateTime } } : { currentDocument: { exists: true } }),
		}),
		remove: (path) => ({ delete: name(path) }),
		// False when a precondition failed (the document changed or already exists).
		commit(writes) {
			for (let start = 0; start < writes.length; start += 400) {
				const response = fetch(`${base}:commit`, {
					method: 'post',
					contentType: 'application/json',
					payload: JSON.stringify({ writes: writes.slice(start, start + 400) }),
				});
				const code = response.getResponseCode();
				if (code >= 300) {
					if (code === 409 || /ALREADY_EXISTS|FAILED_PRECONDITION|NOT_FOUND/.test(response.getContentText())) return false;
					throw new Error(`${code} ${response.getContentText().slice(0, 300)}`);
				}
			}
			return true;
		},
	};
}

function mmAlias_() {
	const pick = (list) => list[Math.floor(Math.random() * list.length)];
	return `${pick(MM_COLOURS)} ${pick(MM_WORDS)} ${10 + Math.floor(Math.random() * 90)}`;
}

function mmId_() {
	return Utilities.getUuid().replace(/-/g, '').slice(0, 20);
}

function mmHasContact_(text) {
	return MM_CONTACT_PATTERN.test(String(text ?? ''));
}

function mmIsOwner_(user, config) {
	return isScoreOwner_(user, config);
}

// Members (and the club account) get a mmMembers document that the rules check; it lasts a day, so
// someone removed from the members group loses access within a day. Suspended members can't come back.
function joinMatchmaker_(request, { user, config }) {
	const email = verifiedEmail_(user);
	if (!email) throw new UserError('Verify your email before using the Matchmaker.');
	const owner = mmIsOwner_(user, config);
	if (!owner && !isClubMember_(user)) return { member: false, groupEmail: CLUB_MEMBERS_GROUP };
	if (request.agree !== true) throw new UserError('Please read and accept the Matchmaker rules first.');
	const api = mmApi_(config.projectId);
	if (api.get(`mmSuspended/${mmSuspensionId_(email)}`)) {
		throw new UserError(`Your Matchmaker access is suspended. Contact ${config.membershipEmail} if you think this is a mistake.`);
	}
	const now = new Date();
	api.commit([api.set(`mmMembers/${user.localId}`, {
		email, verifiedUntil: new Date(now.getTime() + MM_MEMBER_HOURS * 3600000), agreedAt: now, suspended: false,
	})]);
	return { member: true, owner, suspensions: owner ? api.query('mmSuspended').map((item) => item.email).sort() : [] };
}

// A document ID per person (Gmail dots and +tags ignored), in URL-safe characters only.
function mmSuspensionId_(email) {
	return Utilities.base64EncodeWebSafe(emailKey_(email)).replace(/=+$/, '');
}

function mmRequireMember_(user, config, api) {
	const email = verifiedEmail_(user);
	const member = email && api.get(`mmMembers/${user.localId}`);
	if (!member || member.suspended || !(member.verifiedUntil > new Date())) {
		throw new UserError('Reload the Matchmaker page to continue.');
	}
	return email;
}

// Slots: [{ date: 'YYYY-MM-DD', hour }] in Toronto time, on the hour from 7am to 10pm, within 73 hours.
function mmOfferInput_(request, now) {
	const slots = Array.isArray(request.slots) ? request.slots : [];
	if (slots.length < 1 || slots.length > MM_MAX_SLOTS) throw new UserError(`Pick 1 to ${MM_MAX_SLOTS} dates and times.`);
	const latest = now.getTime() + MM_WINDOW_HOURS * 3600000;
	const times = slots.map((slot) => {
		const hour = Number(slot?.hour);
		if (typeof slot?.date !== 'string' || !validDate_(slot.date) || !Number.isInteger(hour) || hour < MM_FIRST_HOUR || hour > MM_LAST_HOUR) {
			throw new UserError('Pick times on the hour from 7am to 10pm.');
		}
		const startsAt = torontoHour_(slot.date, hour);
		if (startsAt <= now || startsAt.getTime() > latest) throw new UserError(`Pick times within the next ${MM_WINDOW_HOURS} hours.`);
		return startsAt;
	}).sort((a, b) => a - b);
	if (new Set(times.map((time) => time.getTime())).size !== times.length) throw new UserError('Pick each time only once.');
	const level = Number(request.level);
	const wantMin = Number(request.wantMin);
	const wantMax = Number(request.wantMax);
	if (![level, wantMin, wantMax].every((value) => MM_LEVELS.includes(value))) throw new UserError('Pick levels from 1.0 to 4.0.');
	if (wantMin > wantMax) throw new UserError('The lowest level you want can’t be above the highest.');
	if (!MM_MATCH_TYPES.includes(request.matchType)) throw new UserError('Pick singles, doubles or either.');
	if (!MM_LOOKING_FOR.includes(request.lookingFor)) throw new UserError('Pick who you’re looking for.');
	const gender = request.lookingFor === 'any' ? '' : request.gender;
	if (request.lookingFor !== 'any' && !['female', 'male'].includes(gender)) {
		throw new UserError('When you look for a female or male player, say your own gender too.');
	}
	const note = optionalText_(request.note ?? '', 'Note', MM_NOTE_LENGTH);
	if (mmHasContact_(note)) throw new UserError('Leave emails, phone numbers and links out of the note; they’re shared when you both release.');
	return { slots: times, lastSlotAt: times[times.length - 1], level, wantMin, wantMax, matchType: request.matchType, lookingFor: request.lookingFor, gender, note };
}

function mmCreateOffer_(request, { user, config }) {
	const api = mmApi_(config.projectId);
	const email = mmRequireMember_(user, config, api);
	const now = new Date();
	const offer = mmOfferInput_(request, now);
	const id = mmId_();
	const alias = mmAlias_();
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	try {
		const open = api.query('mmOwners', [['uid', 'EQUAL', user.localId], ['status', 'EQUAL', 'open']])
			.filter((item) => item.lastSlotAt > now);
		if (open.length >= MM_OPEN_OFFERS) {
			throw new UserError(`You can have ${MM_OPEN_OFFERS} open offers at a time. Close one first.`);
		}
		api.commit([
			api.create(`mmOffers/${id}`, { ...offer, alias, status: 'open', createdAt: now }),
			api.create(`mmOwners/${id}`, { uid: user.localId, email, alias, status: 'open', lastSlotAt: offer.lastSlotAt, createdAt: now }),
			api.create(`mmMyOffers/${user.localId}_${id}`, { uid: user.localId, offerId: id }),
		]);
	} finally {
		lock.releaseLock();
	}
	return { offerId: id, alias };
}

// The offer's owner marks it matched or closes it; its chats carry on.
function mmCloseOffer_(request, { user, config }) {
	const api = mmApi_(config.projectId);
	mmRequireMember_(user, config, api);
	const owner = typeof request.offerId === 'string' && /^[A-Za-z0-9]{1,40}$/.test(request.offerId) && api.get(`mmOwners/${request.offerId}`);
	if (!owner || owner.uid !== user.localId) throw new UserError('Only the person who posted this offer can close it.');
	const status = request.status === 'matched' ? 'matched' : 'closed';
	api.commit([
		api.update(`mmOffers/${owner.id}`, { status }),
		api.update(`mmOwners/${owner.id}`, { status }),
	]);
	return { status };
}

function mmStartChat_(request, { user, config }) {
	const api = mmApi_(config.projectId);
	const email = mmRequireMember_(user, config, api);
	const now = new Date();
	const offerId = typeof request.offerId === 'string' && /^[A-Za-z0-9]{1,40}$/.test(request.offerId) ? request.offerId : '';
	const offer = offerId && api.get(`mmOffers/${offerId}`);
	if (!offer || offer.status !== 'open' || !(offer.lastSlotAt > now)) throw new UserError('This offer is no longer open.');
	const owner = api.get(`mmOwners/${offerId}`);
	if (!owner) throw new UserError('This offer is no longer open.');
	if (owner.uid === user.localId) throw new UserError('This is your own offer.');
	if (offer.lookingFor !== 'any' && request.genderConfirmed !== true) {
		throw new UserError(`This offer is looking for a ${offer.lookingFor} player. Confirm that’s you to start a chat.`);
	}
	const existing = api.query('mmPeople', [['offerId', 'EQUAL', offerId], ['bUid', 'EQUAL', user.localId]]);
	if (existing.length) return { threadId: existing[0].id, existing: true };
	const today = today_(now);
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	const id = mmId_();
	const aliasB = mmAlias_();
	try {
		if (api.query('mmPeople', [['bUid', 'EQUAL', user.localId], ['date', 'EQUAL', today]]).length >= MM_DAILY_CHATS) {
			throw new UserError(`You can start ${MM_DAILY_CHATS} chats a day. Try again tomorrow.`);
		}
		const never = new Date(0);
		api.commit([
			api.create(`mmThreads/${id}`, {
				offerId, aliasA: offer.alias, aliasB, lookingFor: offer.lookingFor, genderConfirmed: offer.lookingFor !== 'any',
				status: 'open', releasedA: false, releasedB: false, revealed: null, lastMessageAt: null, lastFrom: '',
				endsAt: offer.lastSlotAt, createdAt: now,
			}),
			api.create(`mmAccess/${owner.uid}_${id}`, { uid: owner.uid, threadId: id, offerId, role: 'A', lastSentAt: never }),
			api.create(`mmAccess/${user.localId}_${id}`, { uid: user.localId, threadId: id, offerId, role: 'B', lastSentAt: never }),
			api.create(`mmPeople/${id}`, {
				offerId, aUid: owner.uid, aEmail: owner.email, bUid: user.localId, bEmail: email, date: today,
				nameA: '', nameB: '', notifiedA: never, notifiedB: never, endsAt: offer.lastSlotAt, createdAt: now,
			}),
		]);
	} finally {
		lock.releaseLock();
	}
	sendEmail_({
		to: owner.email,
		subject: `Matchmaker: someone wants to play (${offer.alias})`,
		body: [
			`A member started a chat about your offer ${offer.alias}. They appear as ${aliasB}.`,
			'',
			`Reply in the Matchmaker: ${mmUrl_()}?thread=${id}`,
			'',
			'Names and emails stay hidden until you both press Release.',
		].join('\n'),
	});
	return { threadId: id, existing: false };
}

function mmParticipant_(request, user, api) {
	const threadId = typeof request.threadId === 'string' && /^[A-Za-z0-9]{1,40}$/.test(request.threadId) ? request.threadId : '';
	const people = threadId && api.get(`mmPeople/${threadId}`);
	const role = people && (people.aUid === user.localId ? 'A' : people.bUid === user.localId ? 'B' : '');
	if (!role) throw new UserError('Chat not found.');
	return { threadId, people, role, other: role === 'A' ? 'B' : 'A' };
}

// Each side presses Release once; when both have, the chat shows both names and emails.
function mmRelease_(request, { user, config }) {
	const api = mmApi_(config.projectId);
	const email = mmRequireMember_(user, config, api);
	const name = String(user.displayName ?? '').trim().slice(0, 40);
	if (!name) throw new UserError('Set your display name (at the bottom of the page) first; it’s what the other player sees when you both release.');
	const lock = LockService.getScriptLock();
	lock.waitLock(30000);
	let thread;
	let people;
	let role;
	let other;
	try {
		({ people, role, other } = mmParticipant_(request, user, api));
		thread = api.get(`mmThreads/${people.id}`);
		if (!thread || thread.status !== 'open') throw new UserError('This chat is closed.');
		if (thread[`released${role}`]) return { released: true, revealed: Boolean(thread.revealed) };
		const changes = { [`released${role}`]: true };
		const otherReleased = thread[`released${other}`];
		const names = { ...people, [`name${role}`]: name, [`${role.toLowerCase()}Email`]: email };
		if (otherReleased) {
			changes.revealed = { A: { name: names.nameA, email: names.aEmail }, B: { name: names.nameB, email: names.bEmail } };
		}
		api.commit([
			api.update(`mmThreads/${people.id}`, changes),
			api.update(`mmPeople/${people.id}`, { [`name${role}`]: name }),
		]);
		thread = { ...thread, ...changes };
	} finally {
		lock.releaseLock();
	}
	const link = `${mmUrl_()}?thread=${people.id}`;
	const otherEmail = people[`${other.toLowerCase()}Email`];
	if (thread.revealed) {
		for (const side of ['A', 'B']) {
			const them = thread.revealed[side === 'A' ? 'B' : 'A'];
			sendEmail_({
				to: thread.revealed[side].email,
				subject: `Matchmaker: it’s a match with ${them.name}`,
				body: [
					`You both released. ${thread[`alias${side === 'A' ? 'B' : 'A'}`]} is ${them.name}.`,
					'',
					`Name: ${them.name}`,
					`Email: ${them.email}`,
					'',
					'Agree on a time, then book the court: https://app.courtreserve.com',
					'',
					`Your chat: ${link}`,
				].join('\n'),
			});
		}
	} else {
		sendEmail_({
			to: otherEmail,
			subject: 'Matchmaker: your chat partner pressed Release',
			body: [
				`${thread[`alias${role}`]} pressed Release in your chat. If you’d like to play, press Release too; you’ll both see each other’s name and email.`,
				'',
				`Open the chat: ${link}`,
			].join('\n'),
		});
	}
	return { released: true, revealed: Boolean(thread.revealed) };
}

function mmCloseChat_(request, { user, config }) {
	const api = mmApi_(config.projectId);
	mmRequireMember_(user, config, api);
	const { people, role } = mmParticipant_(request, user, api);
	api.commit([api.update(`mmThreads/${people.id}`, { status: 'closed', closedBy: role })]);
	return { closed: true };
}

// Sends the chat and both identities to the club's admin inbox.
function mmReport_(request, { user, config }) {
	const api = mmApi_(config.projectId);
	const email = mmRequireMember_(user, config, api);
	const { people, role } = mmParticipant_(request, user, api);
	const reason = requiredText_(request.reason, 'What happened', 500);
	const key = `mm-reports:${emailKey_(email)}:${today_(new Date())}`;
	const count = Number(readCache_(key) || 0);
	if (count >= MM_DAILY_REPORTS) throw new UserError('You’ve sent several reports today. Email the club directly if it’s urgent.');
	const thread = api.get(`mmThreads/${people.id}`) || {};
	const messages = api.query('messages', [], { parent: `mmThreads/${people.id}`, orderBy: 'at', limit: 500 });
	const stamp = (date) => (date ? Utilities.formatDate(date, TIME_ZONE, 'yyyy-MM-dd HH:mm') : '');
	const sent = sendEmail_({
		to: config.membershipEmail,
		replyTo: email,
		subject: `Matchmaker report from ${email}`,
		body: [
			`${email} (${thread[`alias${role}`] || role}) reported a Matchmaker chat.`,
			'',
			`What happened: ${reason}`,
			'',
			`Offer poster: ${people.aEmail} as ${thread.aliasA || 'A'}`,
			`Responder: ${people.bEmail} as ${thread.aliasB || 'B'}`,
			`Chat: ${people.id}`,
			'',
			'Messages:',
			...messages.map((message) => `${stamp(message.at)} ${message.from === 'A' ? thread.aliasA : thread.aliasB}: ${message.text}`),
			'',
			`To suspend someone from the Matchmaker, sign in to ${mmUrl_()} with the club account and use Club controls.`,
		].join('\n'),
	});
	if (!sent) throw new Error('Could not send the report email.');
	writeCache_(key, String(count + 1), 86400);
	return { reported: true };
}

// The club account suspends or restores a member by email. Suspending also ends their access and
// closes their open offers.
function mmSuspend_(request, { user, config }) {
	if (!mmIsOwner_(user, config)) throw new UserError('Only the club account can suspend members.');
	const email = validEmail_(request.email, 'member’s');
	const api = mmApi_(config.projectId);
	const id = mmSuspensionId_(email);
	if (request.restore === true) {
		api.commit([api.remove(`mmSuspended/${id}`)]);
	} else {
		const writes = [api.set(`mmSuspended/${id}`, { email, at: new Date() })];
		for (const member of api.query('mmMembers').filter((item) => sameEmail_(item.email, email))) {
			writes.push(api.update(`mmMembers/${member.id}`, { suspended: true, verifiedUntil: new Date(0) }));
		}
		for (const owner of api.query('mmOwners', [['status', 'EQUAL', 'open']]).filter((item) => sameEmail_(item.email, email))) {
			writes.push(api.update(`mmOffers/${owner.id}`, { status: 'closed' }), api.update(`mmOwners/${owner.id}`, { status: 'closed' }));
		}
		api.commit(writes);
	}
	return { suspensions: api.query('mmSuspended').map((item) => item.email).sort() };
}

// Every 5 minutes: email people about unanswered messages (at most hourly per chat), and delete
// offers and chats a week after their last time slot.
function matchmakerTick() {
	const config = loadConfig_(PropertiesService.getScriptProperties());
	const api = mmApi_(config.projectId);
	const now = new Date();
	mmNotifyMessages_(api, now);
	mmCleanup_(api, now);
}

function mmNotifyMessages_(api, now) {
	const since = new Date(now.getTime() - 2 * MM_MESSAGE_EMAIL_MS);
	let sent = 0;
	for (const thread of api.query('mmThreads', [['lastMessageAt', 'GREATER_THAN', since]])) {
		const to = thread.lastFrom === 'A' ? 'B' : thread.lastFrom === 'B' ? 'A' : '';
		if (!to || thread.status !== 'open' || now - thread.lastMessageAt < MM_MESSAGE_QUIET_MS) continue;
		const people = api.get(`mmPeople/${thread.id}`);
		const notified = people?.[`notified${to}`] || new Date(0);
		if (!people || notified >= thread.lastMessageAt || now - notified < MM_MESSAGE_EMAIL_MS) continue;
		if (!api.commit([api.update(`mmPeople/${thread.id}`, { [`notified${to}`]: now }, people.updateTime)])) continue;
		const from = thread.revealed ? thread.revealed[thread.lastFrom].name : thread[`alias${thread.lastFrom}`];
		if (sendEmail_({
			to: people[`${to.toLowerCase()}Email`],
			subject: `Matchmaker: new message from ${from}`,
			body: [`${from} sent you a message in the Matchmaker.`, '', `Read and reply: ${mmUrl_()}?thread=${thread.id}`].join('\n'),
		})) sent += 1;
	}
	return sent;
}

function mmCleanup_(api, now) {
	const cutoff = new Date(now.getTime() - MM_KEEP_DAYS * DAY_MS);
	const writes = [];
	for (const owner of api.query('mmOwners', [['lastSlotAt', 'LESS_THAN', cutoff]])) {
		writes.push(api.remove(`mmOffers/${owner.id}`), api.remove(`mmOwners/${owner.id}`), api.remove(`mmMyOffers/${owner.uid}_${owner.id}`));
	}
	for (const people of api.query('mmPeople', [['endsAt', 'LESS_THAN', cutoff]])) {
		for (const message of api.query('messages', [], { parent: `mmThreads/${people.id}` })) {
			writes.push(api.remove(`mmThreads/${people.id}/messages/${message.id}`));
		}
		writes.push(
			api.remove(`mmThreads/${people.id}`),
			api.remove(`mmAccess/${people.aUid}_${people.id}`),
			api.remove(`mmAccess/${people.bUid}_${people.id}`),
			api.remove(`mmPeople/${people.id}`),
		);
	}
	api.commit(writes);
	return writes.length;
}

// Run once from the Apps Script editor.
function installMatchmakerTrigger() {
	for (const trigger of ScriptApp.getProjectTriggers()) {
		if (trigger.getHandlerFunction() === 'matchmakerTick') ScriptApp.deleteTrigger(trigger);
	}
	ScriptApp.newTrigger('matchmakerTick').timeBased().everyMinutes(5).create();
	console.log('Matchmaker message emails and clean-up run every 5 minutes.');
}
