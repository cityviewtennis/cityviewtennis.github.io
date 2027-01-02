import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { fakeFirestore } from './fake-firestore.js';
import { loadAppsScript } from './load-apps-script.js';

const OWNER = 'cityviewtennis@gmail.com';
const config = { projectId: 'cvtc-apps', ownerEmail: OWNER, membershipEmail: 'admin@cityviewtennis.ca' };

function setup({ members = ['alice@gmail.com'], mailFails = false } = {}) {
	const store = fakeFirestore();
	const emails = [];
	const context = createContext({
		console: { error() {}, log() {} },
		CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
		GroupsApp: { getGroupByEmail: () => ({ hasUser: (email) => members.includes(email) }) },
		MailApp: {
			sendEmail: (message) => {
				if (mailFails) throw new Error('Service invoked too many times');
				emails.push(message);
			},
		},
		ScriptApp: { getOAuthToken: () => 'token' },
		Utilities: { formatDate: (date, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'full', timeStyle: 'short' }).format(date) },
		UrlFetchApp: { fetch: (url, options) => store.fetch(url, options) },
	});
	loadAppsScript(context);
	const user = (name, extra = {}) => ({ localId: `uid-${name}`, email: name.includes('@') ? name : `${name}@gmail.com`, emailVerified: true, ...extra });
	const call = (action, name, request = {}) => context.actions_()[action](request, { user: typeof name === 'string' ? user(name) : { localId: 'uid-x', ...name }, config });
	return { store, emails, call };
}

const text = (value) => ({ stringValue: value });
const list = (...values) => ({ arrayValue: { values: values.map(text) } });

function seedSlam(store, fields = {}) {
	store.put('gsSlams/2027-wim', {
		name: text('Wimbledon 2027'),
		status: text('open'),
		lockAt: { timestampValue: new Date(Date.now() + 3600000).toISOString() },
		prize: text('A can of balls'),
		players: { mapValue: { fields: { women: list(...Array.from({ length: 8 }, (_, i) => `W${i}`)), men: list(...Array.from({ length: 16 }, (_, i) => `M${i}`)) } } },
		...fields,
	});
}

test('members and the club account join for a day; others are sent to the membership request', () => {
	const { store, call } = setup();
	assert.deepEqual({ ...call('joinGrandSlam', 'alice') }, { member: true, owner: false });
	assert.ok(store.data('gsMembers/uid-alice').verifiedUntil.timestampValue > new Date().toISOString());
	assert.equal(call('joinGrandSlam', 'stranger').member, false);
	assert.equal(store.data('gsMembers/uid-stranger'), undefined);
	assert.equal(call('joinGrandSlam', OWNER).owner, true);
	assert.throws(() => call('joinGrandSlam', { email: 'alice@gmail.com', emailVerified: false }), /Verify your email/);
});

test('the club account announces an open round once, to the members mailing list', () => {
	const { store, emails, call } = setup();
	seedSlam(store);
	assert.throws(() => call('gsAnnounce', 'alice', { slamId: '2027-wim' }), /Only the club account/);
	assert.throws(() => call('gsAnnounce', OWNER, { slamId: '../x' }), /not found/);
	assert.equal(call('gsAnnounce', OWNER, { slamId: '2027-wim' }).sent, true);
	const [email] = emails;
	assert.equal(email.to, 'cityviewmembers@googlegroups.com');
	assert.equal(email.subject, 'Grand Slam Guess is open: Wimbledon 2027');
	assert.match(email.body, /Women’s singles: the top 8\nMen’s singles: the top 16\nGuesses close: .+\(Toronto time\)\nPrize: A can of balls/);
	assert.match(email.body, /https:\/\/go\.cityviewtennis\.ca\/grand-slam\//);
	assert.match(email.htmlBody, /Grand Slam Guess is open/);
	assert.ok(store.data('gsSlams/2027-wim').announcedAt);
	assert.equal(call('gsAnnounce', OWNER, { slamId: '2027-wim' }).sent, false);
	assert.equal(emails.length, 1);

	const planned = setup();
	seedSlam(planned.store, { status: text('planned') });
	assert.throws(() => planned.call('gsAnnounce', OWNER, { slamId: '2027-wim' }), /Release the round/);
	const failing = setup({ mailFails: true });
	seedSlam(failing.store);
	assert.throws(() => failing.call('gsAnnounce', OWNER, { slamId: '2027-wim' }), /Could not send/);
	assert.equal(failing.store.data('gsSlams/2027-wim').announcedAt, undefined);
});
