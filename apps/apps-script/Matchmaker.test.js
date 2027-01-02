import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const OWNER = 'cityviewtennis@gmail.com';
const config = { projectId: 'cvtc-apps', ownerEmail: OWNER, membershipEmail: 'admin@cityviewtennis.ca' };
const BASE = 'https://firestore.googleapis.com/v1/projects/cvtc-apps/databases/(default)/documents';
const NAME_PREFIX = 'projects/cvtc-apps/databases/(default)/documents/';

// A small in-memory Firestore REST API: get, runQuery (EQUAL, LESS_THAN, GREATER_THAN, orderBy) and commit.
function fakeFirestore() {
	const docs = new Map();
	let clock = 0;
	const stamp = () => `2027-01-01T00:00:00.${String(clock += 1).padStart(6, '0')}Z`;
	const plain = (value) => {
		if (!value || 'nullValue' in value) return null;
		if ('timestampValue' in value) return Date.parse(value.timestampValue);
		return value.stringValue ?? value.booleanValue ?? Number(value.integerValue ?? value.doubleValue);
	};
	const response = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
	return {
		docs,
		data: (path) => docs.get(path)?.fields,
		put: (path, fields) => docs.set(path, { name: NAME_PREFIX + path, fields, updateTime: stamp() }),
		fetch(url, options = {}) {
			if (url.endsWith(':commit')) {
				const { writes } = JSON.parse(options.payload);
				for (const write of writes) {
					const path = (write.delete ?? write.update.name).slice(NAME_PREFIX.length);
					const current = docs.get(path);
					if (write.currentDocument?.exists === false && current) return response(409, { error: { status: 'ALREADY_EXISTS' } });
					if (write.currentDocument?.exists === true && !current) return response(404, { error: { status: 'NOT_FOUND' } });
					if (write.currentDocument?.updateTime && current?.updateTime !== write.currentDocument.updateTime) {
						return response(400, { error: { status: 'FAILED_PRECONDITION' } });
					}
				}
				for (const write of writes) {
					if (write.delete) {
						docs.delete(write.delete.slice(NAME_PREFIX.length));
						continue;
					}
					const path = write.update.name.slice(NAME_PREFIX.length);
					const fields = write.updateMask ? { ...docs.get(path)?.fields, ...write.update.fields } : write.update.fields;
					docs.set(path, { name: write.update.name, fields, updateTime: stamp() });
				}
				return response(200, {});
			}
			if (url.endsWith(':runQuery')) {
				const parent = url.slice(BASE.length, -':runQuery'.length).replace(/^\//, '');
				const { structuredQuery: q } = JSON.parse(options.payload);
				const prefix = `${parent ? `${parent}/` : ''}${q.from[0].collectionId}/`;
				const filters = q.where ? (q.where.compositeFilter?.filters ?? [q.where]).map((filter) => filter.fieldFilter) : [];
				let found = [...docs.entries()].filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
					.map(([, doc]) => doc)
					.filter((doc) => filters.every(({ field, op, value }) => {
						const actual = plain(doc.fields[field.fieldPath]);
						const wanted = plain(value);
						if (actual === null || actual === undefined) return false;
						return op === 'EQUAL' ? actual === wanted : op === 'LESS_THAN' ? actual < wanted : actual > wanted;
					}));
				if (q.orderBy) found = found.sort((a, b) => plain(a.fields[q.orderBy[0].field.fieldPath]) - plain(b.fields[q.orderBy[0].field.fieldPath]));
				return response(200, found.map((document) => ({ document })));
			}
			const doc = docs.get(url.slice(BASE.length + 1));
			return doc ? response(200, doc) : response(404, {});
		},
	};
}

function setup({ members = ['alice@gmail.com', 'bob@gmail.com', 'carol@gmail.com'] } = {}) {
	const store = fakeFirestore();
	const emails = [];
	const cache = new Map();
	let uuid = 0;
	const context = createContext({
		console: { error() {}, log() {} },
		LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
		CacheService: { getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }) },
		GroupsApp: { getGroupByEmail: () => ({ hasUser: (email) => members.includes(email) }) },
		MailApp: { sendEmail: (message) => emails.push(message) },
		ScriptApp: { getOAuthToken: () => 'token' },
		Utilities: {
			getUuid: () => `${String(uuid += 1).padStart(8, '0')}-0000-4000-8000-000000000000`,
			formatDate: (date, zone, pattern) => (pattern === 'yyyy-MM-dd HH:mm'
				? new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' }).format(date)
				: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(date)),
			base64EncodeWebSafe: (text) => Buffer.from(text).toString('base64url'),
		},
		UrlFetchApp: { fetch: (url, options) => store.fetch(url, options) },
	});
	loadAppsScript(context);
	const user = (name, extra = {}) => ({ localId: `uid-${name}`, email: `${name}@gmail.com`, emailVerified: true, displayName: name[0].toUpperCase() + name.slice(1), ...extra });
	const call = (action, name, request = {}) => context.actions_()[action](request, { user: typeof name === 'string' ? user(name) : name, config });
	return { c: context, store, emails, user, call };
}

// Toronto date and hour a given number of hours from now, rounded up to the next whole hour.
function slotIn(hours) {
	const date = new Date(Math.ceil((Date.now() + hours * 3600000) / 3600000) * 3600000);
	const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
	}).formatToParts(date).map((part) => [part.type, part.value]));
	return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

// A slot on the hour between 7am and 10pm, at least `after` hours ahead.
function daytimeSlot(after = 2) {
	for (let hours = after; hours < after + 30; hours += 1) {
		const slot = slotIn(hours);
		if (slot.hour >= 7 && slot.hour <= 22) return slot;
	}
	throw new Error('no daytime slot');
}

const offerRequest = (extra = {}) => ({
	slots: [daytimeSlot()], level: 3, wantMin: 2.5, wantMax: 3.5, matchType: 'singles', lookingFor: 'any', note: 'Friendly hit', ...extra,
});

function joined(names = ['alice', 'bob', 'carol']) {
	const world = setup();
	for (const name of names) world.call('joinMatchmaker', name, { agree: true });
	return world;
}

test('members who accept the rules join for a day; others and suspended members can’t', () => {
	const { call, store, c } = setup();
	assert.equal(call('joinMatchmaker', 'dave', { agree: true }).member, false);
	assert.throws(() => call('joinMatchmaker', 'alice', {}), /accept the Matchmaker rules/);
	assert.equal(call('joinMatchmaker', 'alice', { agree: true }).member, true);
	const member = c.firestoreData_(store.data('mmMembers/uid-alice'));
	assert.equal(member.email, 'alice@gmail.com');
	assert.ok(member.verifiedUntil > new Date(Date.now() + 23 * 3600000));

	assert.throws(() => call('mmSuspend', 'alice', { email: 'bob@gmail.com' }), /Only the club account/);
	assert.deepEqual([...call('mmSuspend', { localId: 'uid-club', email: OWNER, emailVerified: true }, { email: 'B.ob@gmail.com' }).suspensions], ['b.ob@gmail.com']);
	assert.throws(() => call('joinMatchmaker', 'bob', { agree: true }), /suspended/);
	call('mmSuspend', { localId: 'uid-club', email: OWNER, emailVerified: true }, { email: 'bob@gmail.com', restore: true });
	assert.equal(call('joinMatchmaker', 'bob', { agree: true }).member, true);
});

test('offers are checked, capped at two open ones, and never hold the poster’s identity', () => {
	const { call, store, c } = joined();
	const bad = (extra, pattern) => assert.throws(() => call('mmCreateOffer', 'alice', offerRequest(extra)), pattern);
	bad({ slots: [] }, /1 to 5/);
	bad({ slots: Array.from({ length: 6 }, (_, index) => daytimeSlot(2 + index)) }, /1 to 5/);
	bad({ slots: [daytimeSlot(80)] }, /within the next 73 hours/);
	bad({ slots: [{ ...daytimeSlot(), hour: 6 }] }, /7am to 10pm/);
	bad({ slots: [daytimeSlot(), daytimeSlot()] }, /only once/);
	bad({ level: 4.5 }, /1\.0 to 4\.0/);
	bad({ wantMin: 3.5, wantMax: 2.5 }, /can’t be above/);
	bad({ lookingFor: 'female' }, /your own gender/);
	bad({ note: 'text me 613 555 0199' }, /Leave emails, phone numbers and links out/);
	assert.throws(() => call('mmCreateOffer', 'dave', offerRequest()), /Reload the Matchmaker/);

	const { offerId, alias } = call('mmCreateOffer', 'alice', offerRequest({ lookingFor: 'female', gender: 'female' }));
	const offer = c.firestoreData_(store.data(`mmOffers/${offerId}`));
	assert.equal(offer.alias, alias);
	assert.equal(offer.gender, 'female');
	assert.equal(offer.level, 3);
	assert.equal(offer.wantMin, 2.5);
	assert.ok(!JSON.stringify(store.data(`mmOffers/${offerId}`)).includes('alice'));
	assert.equal(c.firestoreData_(store.data(`mmOwners/${offerId}`)).email, 'alice@gmail.com');
	assert.ok(store.docs.has(`mmMyOffers/uid-alice_${offerId}`));
	call('mmCreateOffer', 'alice', offerRequest());
	assert.throws(() => call('mmCreateOffer', 'alice', offerRequest()), /2 open offers/);
	call('mmCloseOffer', 'alice', { offerId, status: 'matched' });
	assert.equal(c.firestoreData_(store.data(`mmOffers/${offerId}`)).status, 'matched');
	call('mmCreateOffer', 'alice', offerRequest());
	assert.throws(() => call('mmCloseOffer', 'bob', { offerId }), /Only the person who posted/);
});

test('starting a chat gives each side a nickname and access, emails the poster, and is capped per day', () => {
	const { call, store, emails, c } = joined();
	const { offerId } = call('mmCreateOffer', 'alice', offerRequest({ lookingFor: 'male', gender: 'female' }));
	assert.throws(() => call('mmStartChat', 'alice', { offerId, genderConfirmed: true }), /your own offer/);
	assert.throws(() => call('mmStartChat', 'bob', { offerId }), /looking for a male player/);
	const { threadId } = call('mmStartChat', 'bob', { offerId, genderConfirmed: true });
	const thread = c.firestoreData_(store.data(`mmThreads/${threadId}`));
	assert.equal(thread.status, 'open');
	assert.equal(thread.revealed, null);
	assert.notEqual(thread.aliasA, thread.aliasB);
	assert.ok(!/alice|bob/.test(JSON.stringify(store.data(`mmThreads/${threadId}`))));
	assert.equal(c.firestoreData_(store.data(`mmAccess/uid-alice_${threadId}`)).role, 'A');
	assert.equal(c.firestoreData_(store.data(`mmAccess/uid-bob_${threadId}`)).role, 'B');
	assert.equal(emails.length, 1);
	assert.equal(emails[0].to, 'alice@gmail.com');
	assert.doesNotMatch(emails[0].body, /bob/i);
	assert.deepEqual({ ...call('mmStartChat', 'bob', { offerId, genderConfirmed: true }) }, { threadId, existing: true });

	const world = joined();
	const offers = [1, 2].map(() => world.call('mmCreateOffer', 'alice', offerRequest()).offerId)
		.concat([1, 2].map(() => world.call('mmCreateOffer', 'carol', offerRequest()).offerId));
	for (const id of offers) world.call('mmStartChat', 'bob', { offerId: id });
	const today = world.c.today_(new Date());
	for (let index = 0; index < 16; index += 1) {
		world.store.put(`mmPeople/extra${index}`, { bUid: { stringValue: 'uid-bob' }, date: { stringValue: today }, offerId: { stringValue: `x${index}` } });
	}
	world.call('mmCloseOffer', 'alice', { offerId: offers[0] });
	const next = world.call('mmCreateOffer', 'alice', offerRequest()).offerId;
	assert.throws(() => world.call('mmStartChat', 'bob', { offerId: next }), /20 chats a day/);
});

test('names and emails appear only when both sides release, and both get an email', () => {
	const { call, store, emails, c, user } = joined();
	const { offerId } = call('mmCreateOffer', 'alice', offerRequest());
	const { threadId } = call('mmStartChat', 'bob', { offerId });
	assert.throws(() => call('mmRelease', user('bob', { displayName: ' ' }), { threadId }), /display name/);
	assert.throws(() => call('mmRelease', 'carol', { threadId }), /Chat not found/);
	assert.equal(call('mmRelease', 'bob', { threadId }).revealed, false);
	assert.equal(c.firestoreData_(store.data(`mmThreads/${threadId}`)).revealed, null);
	assert.equal(emails.at(-1).to, 'alice@gmail.com');
	assert.match(emails.at(-1).subject, /pressed Release/);
	assert.doesNotMatch(emails.at(-1).body, /Bob|bob@/);

	assert.equal(call('mmRelease', 'alice', { threadId }).revealed, true);
	const { revealed } = c.firestoreData_(store.data(`mmThreads/${threadId}`));
	assert.deepEqual(JSON.parse(JSON.stringify(revealed)), { A: { name: 'Alice', email: 'alice@gmail.com' }, B: { name: 'Bob', email: 'bob@gmail.com' } });
	const [toAlice, toBob] = emails.slice(-2);
	assert.equal(toAlice.to, 'alice@gmail.com');
	assert.match(toAlice.body, /Email: bob@gmail\.com/);
	assert.equal(toBob.to, 'bob@gmail.com');
	assert.match(toBob.body, /Email: alice@gmail\.com/);
	assert.match(toBob.body, /courtreserve/);
});

test('reports go to the club with both identities and the messages', () => {
	const { call, store, emails } = joined();
	const { offerId } = call('mmCreateOffer', 'alice', offerRequest());
	const { threadId } = call('mmStartChat', 'bob', { offerId });
	store.put(`mmThreads/${threadId}/messages/m1`, { from: { stringValue: 'A' }, text: { stringValue: 'Rude words' }, at: { timestampValue: new Date().toISOString() } });
	call('mmReport', 'bob', { threadId, reason: 'Rude' });
	const report = emails.at(-1);
	assert.equal(report.to, 'admin@cityviewtennis.ca');
	assert.equal(report.replyTo, 'bob@gmail.com');
	assert.match(report.body, /Offer poster: alice@gmail\.com/);
	assert.match(report.body, /Responder: bob@gmail\.com/);
	assert.match(report.body, /: Rude words/);
	assert.throws(() => call('mmReport', 'carol', { threadId, reason: 'x' }), /Chat not found/);
	call('mmCloseChat', 'alice', { threadId });
});

test('unanswered messages are emailed after a quiet spell, at most hourly; old offers and chats are deleted', () => {
	const { call, store, emails, c } = joined();
	const { offerId } = call('mmCreateOffer', 'alice', offerRequest());
	const { threadId } = call('mmStartChat', 'bob', { offerId });
	const api = c.mmApi_('cvtc-apps');
	const now = new Date();
	const lastMessageAt = new Date(now.getTime() - 6 * 60000);
	api.commit([api.update(`mmThreads/${threadId}`, { lastMessageAt, lastFrom: 'B' })]);
	const before = emails.length;
	assert.equal(c.mmNotifyMessages_(api, now), 1);
	assert.equal(emails.at(-1).to, 'alice@gmail.com');
	assert.match(emails.at(-1).subject, /new message from/);
	assert.equal(c.mmNotifyMessages_(api, new Date(now.getTime() + 30 * 60000)), 0);
	api.commit([api.update(`mmThreads/${threadId}`, { lastMessageAt: new Date(now.getTime() + 20 * 60000), lastFrom: 'B' })]);
	assert.equal(c.mmNotifyMessages_(api, new Date(now.getTime() + 70 * 60000)), 1);
	assert.equal(emails.length, before + 2);

	store.put(`mmThreads/${threadId}/messages/m1`, { from: { stringValue: 'A' } });
	assert.equal(c.mmCleanup_(api, now), 0);
	c.mmCleanup_(api, new Date(now.getTime() + 9 * 86400000));
	assert.deepEqual([...store.docs.keys()].filter((path) => /^mm(Offers|Owners|MyOffers|Threads|Access|People)\//.test(path)), []);
});
