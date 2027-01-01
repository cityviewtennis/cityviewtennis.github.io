import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

function setup({ members = [], mailFails = false } = {}) {
	const cache = new Map();
	const emails = [];
	const context = createContext({
		console: { error() {}, log() {} },
		CacheService: {
			getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }),
		},
		GroupsApp: { getGroupByEmail: () => ({ hasUser: (email) => members.includes(email) }) },
		MailApp: {
			sendEmail: (message) => {
				if (mailFails) throw new Error('Service invoked too many times');
				emails.push(message);
			},
		},
	});
	loadAppsScript(context);
	return { c: context, emails };
}

const config = { membershipEmail: 'admin@cityviewtennis.ca' };
const user = (email, extra = {}) => ({ email, emailVerified: true, ...extra });

test('every email gets the sender name and an escaped, branded HTML version of its text', () => {
	const { c, emails } = setup();
	assert.equal(c.sendEmail_({ to: 'a@gmail.com', subject: 'Issue <1>', body: 'Hi & welcome.\n\nIssue: ISS-1\nOpen https://go.cityviewtennis.ca/issues/.' }), true);
	const [message] = emails;
	assert.equal(message.name, 'City View Tennis Club');
	assert.equal(message.body, 'Hi & welcome.\n\nIssue: ISS-1\nOpen https://go.cityviewtennis.ca/issues/.');
	assert.match(message.htmlBody, /<img src="https:\/\/go\.cityviewtennis\.ca\/logo-96\.png"/);
	assert.match(message.htmlBody, />Issue &lt;1&gt;<\/h1>/);
	assert.match(message.htmlBody, /Hi &amp; welcome\./);
	assert.match(message.htmlBody, /<strong[^>]*>Issue:<\/strong> ISS-1/);
	assert.match(message.htmlBody, /<a href="https:\/\/go\.cityviewtennis\.ca\/issues\/"[^>]*>https:\/\/go\.cityviewtennis\.ca\/issues\/<\/a>\./);
	c.sendEmail_({ to: 'a@gmail.com', subject: 'Custom', body: 'Text', htmlBody: '<p>Own</p>' });
	assert.equal(emails[1].htmlBody, '<p>Own</p>');
});

test('a non-member’s mailing list request goes to the admin inbox, with replies going to them', () => {
	const { c, emails } = setup();
	const request = { app: 'scorekeeper', orderNumber: ' 123456 ', primaryAccount: 'Pat Lee', alias: '' };
	assert.deepEqual({ ...c.requestClubMembership_(request, user('sam@gmail.com', { displayName: 'Sam' }), config) }, { member: false, sent: true });
	const [message] = emails;
	assert.deepEqual([message.to, message.cc, message.replyTo, message.subject], ['admin@cityviewtennis.ca', 'sam@gmail.com', 'sam@gmail.com', 'Mailing list request: Sam']);
	assert.match(message.body, /from the Scorekeeper\./);
	assert.match(message.htmlBody, /<strong[^>]*>Sign-in email:<\/strong> <a href="mailto:sam@gmail.com"/);
	assert.match(message.body, /Order number: 123456\nPrimary account: Pat Lee\nAlso known as: not given/);
	assert.throws(() => c.requestClubMembership_(request, user('s.am+x@gmail.com'), config), /already sent a request/);
	assert.equal(emails.length, 1);
});

test('mailing list requests are checked before anything is sent', () => {
	const { c, emails } = setup({ members: ['member@gmail.com'] });
	const request = { app: 'photo-contest' };
	assert.deepEqual({ ...c.requestClubMembership_(request, user('member@gmail.com'), config) }, { member: true, sent: false });
	assert.throws(() => c.requestClubMembership_(request, user('new@gmail.com', { emailVerified: false }), config), /Verify your email/);
	assert.throws(() => c.requestClubMembership_({ app: 'other' }, user('new@gmail.com'), config), /Unknown app/);
	assert.throws(() => c.requestClubMembership_({ ...request, orderNumber: '1234567890' }, user('new@gmail.com'), config), /at most 9/);
	assert.throws(() => c.requestClubMembership_({ ...request, orderNumber: '12 34' }, user('new@gmail.com'), config), /only letters, digits/);
	assert.equal(emails.length, 0);
	// A failed send isn't remembered, so the user can try again.
	const failing = setup({ mailFails: true });
	assert.throws(() => failing.c.requestClubMembership_(request, user('new@gmail.com'), config), /Could not send/);
	assert.throws(() => failing.c.requestClubMembership_(request, user('new@gmail.com'), config), /Could not send/);
});
