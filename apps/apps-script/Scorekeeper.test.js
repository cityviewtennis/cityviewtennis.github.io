import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const OWNER = 'cityviewtennis@gmail.com';

function setup({ members = ['member@gmail.com'], conflict = false, match = null, claimed = [], contacts = null, queued = [] } = {}) {
	const commits = [];
	const queries = [];
	const events = [];
	const emails = [];
	const context = createContext({
		console: { error() {}, log() {} },
		LockService: { getScriptLock: () => ({ waitLock: () => events.push('lock'), releaseLock: () => events.push('unlock') }) },
		CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
		GroupsApp: { getGroupByEmail: () => ({ hasUser: (email) => members.includes(email) }) },
		MailApp: { sendEmail: (message) => emails.push(message) },
		ScriptApp: { getOAuthToken: () => 'token' },
		Utilities: {
			getUuid: () => 'abcdef12-3456-7890-abcd-ef1234567890',
			formatDate: (date, zone, pattern) => (pattern === 'EEEE, MMMM d, yyyy'
				? new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(date)
				: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(date)),
		},
		UrlFetchApp: {
			fetch: (url, options = {}) => {
				if (url.endsWith(':commit')) {
					events.push('commit');
					commits.push(JSON.parse(options.payload).writes);
					return conflict
						? { getResponseCode: () => 409, getContentText: () => '{"error":{"status":"ALREADY_EXISTS"}}' }
						: { getResponseCode: () => 200, getContentText: () => '{}' };
				}
				if (url.endsWith(':runQuery')) {
					events.push('query');
					const structuredQuery = JSON.parse(options.payload).structuredQuery;
					queries.push(structuredQuery);
					if (structuredQuery.where.fieldFilter?.field.fieldPath === 'resultEmail') {
						return { getResponseCode: () => 200, getContentText: () => JSON.stringify(queued.map((document) => ({ document }))) };
					}
					return { getResponseCode: () => 200, getContentText: () => JSON.stringify(claimed.map((hours) => ({ document: { fields: { hours: { integerValue: String(hours) } } } }))) };
				}
				if (url.endsWith('/people/contacts')) {
					if (contacts === 'error') return { getResponseCode: () => 503, getContentText: () => 'unavailable' };
					return contacts
						? { getResponseCode: () => 200, getContentText: () => JSON.stringify({ fields: contacts }) }
						: { getResponseCode: () => 404, getContentText: () => '{}' };
				}
				if (url.includes('/points?')) {
					return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ documents: [{ name: 'x/points/1' }, { name: 'x/points/2' }] }) };
				}
				return { getResponseCode: () => 200, getContentText: () => JSON.stringify(match) };
			},
		},
	});
	loadAppsScript(context);
	return { c: context, commits, queries, events, emails };
}

const user = (email) => ({ email, emailVerified: true, displayName: 'Pat Lee' });
const config = { projectId: 'cvtc-apps', ownerEmail: OWNER };
const matchDocument = (fields = {}) => ({
	name: 'projects/cvtc-apps/databases/(default)/documents/scoreMatches/m1',
	updateTime: '2027-07-01T12:00:00Z',
	fields: {
		date: { stringValue: '2099-07-01' },
		court: { integerValue: '3' },
		startHour: { integerValue: '18' },
		hours: { integerValue: '2' },
		umpireEmail: { stringValue: 'member@gmail.com' },
		pointCount: { integerValue: '0' },
		...fields,
	},
});

test('members claim 1 or 2 hours today from 7am to 10pm; the owner can claim up to 4 hours up to 60 days ahead', () => {
	const { c } = setup();
	const now = new Date('2027-07-01T14:30:00Z'); // 10:30am in Toronto (EDT)
	const claim = c.scoreClaimInput_({ court: 2, startHour: 10, hours: 2, date: '2027-07-09' }, { owner: false, now });
	assert.equal(claim.date, '2027-07-01');
	assert.equal(claim.startsAt.toISOString(), '2027-07-01T14:00:00.000Z');
	assert.equal(claim.endsAt.toISOString(), '2027-07-01T16:00:00.000Z');
	const bad = (request, owner = false) => assert.throws(() => c.scoreClaimInput_(request, { owner, now }), c.UserError);
	bad({ court: 6, startHour: 12, hours: 1 });
	bad({ court: 1, startHour: 6, hours: 1 });
	bad({ court: 1, startHour: 23, hours: 1 });
	bad({ court: 1, startHour: 12, hours: 3 });
	bad({ court: 1, startHour: 9, hours: 1 });
	bad({ court: 1, startHour: 22, hours: 3 }, true);
	bad({ court: 1, startHour: 12, hours: 2, date: '2027-06-30' }, true);
	bad({ court: 1, startHour: 12, hours: 2, date: '2027-09-01' }, true);
	const owner = c.scoreClaimInput_({ court: 5, startHour: 20, hours: 4, date: '2027-12-01' }, { owner: true, now: new Date('2027-11-01T12:00:00Z') });
	assert.equal(owner.startsAt.toISOString(), '2027-12-02T01:00:00.000Z');
	assert.equal(owner.endsAt.toISOString(), '2027-12-02T05:00:00.000Z');
});

test('a claim creates the match and one slot per hour in one commit, and fails if any hour is taken', () => {
	const { c, commits } = setup();
	const result = c.claimCourt_({ court: 3, startHour: 21, hours: 2 }, { user: user('Member@gmail.com'), config });
	assert.equal(result.matchId, 'abcdef1234567890abcd');
	const writes = commits[0];
	assert.equal(writes.length, 3);
	assert.match(writes[0].update.name, /scoreSlots\/\d{4}-\d{2}-\d{2}_3_21$/);
	assert.match(writes[1].update.name, /_3_22$/);
	assert.ok(writes.every((write) => write.currentDocument.exists === false));
	const fields = writes[2].update.fields;
	assert.equal(fields.umpireEmail.stringValue, 'member@gmail.com');
	assert.equal(fields.umpireName.stringValue, 'Pat Lee');
	assert.equal(fields.pointCount.integerValue, '0');
	assert.deepEqual(fields.startedAt, { nullValue: null });
	assert.deepEqual(JSON.parse(JSON.stringify([fields.private, fields.emailTo, fields.resultEmail])), [
		{ booleanValue: false }, { arrayValue: { values: [] } }, { nullValue: null },
	]);

	assert.throws(() => c.claimCourt_({ court: 3, startHour: 21, hours: 1 }, { user: user('stranger@gmail.com'), config }), /Only club members/);
	const busy = setup({ claimed: [1] });
	assert.throws(() => busy.c.claimCourt_({ court: 1, startHour: 21, hours: 2 }, { user: user('member@gmail.com'), config }), /up to 2 hours a day/);
	assert.deepEqual(busy.queries[0].where.compositeFilter.filters.map((f) => f.fieldFilter.value.stringValue).slice(1), ['member@gmail.com']);
	busy.c.claimCourt_({ court: 1, startHour: 21, hours: 1 }, { user: user('member@gmail.com'), config });
	const ownerBusy = setup({ claimed: [4] });
	ownerBusy.c.claimCourt_({ court: 1, startHour: 20, hours: 2 }, { user: user(OWNER), config });
	assert.equal(ownerBusy.queries.length, 0);

	const taken = setup({ conflict: true });
	assert.throws(() => taken.c.claimCourt_({ court: 3, startHour: 21, hours: 1 }, { user: user('member@gmail.com'), config }), /already claimed/);
});

test('the daily-hours check and the claim commit run under one script lock', () => {
	const { c, events } = setup({ claimed: [1] });
	c.claimCourt_({ court: 1, startHour: 21, hours: 1 }, { user: user('member@gmail.com'), config });
	assert.deepEqual(events, ['lock', 'query', 'commit', 'unlock']);

	const full = setup({ claimed: [2] });
	assert.throws(() => full.c.claimCourt_({ court: 1, startHour: 21, hours: 1 }, { user: user('member@gmail.com'), config }), /up to 2 hours a day/);
	assert.deepEqual(full.events, ['lock', 'query', 'unlock']);
});

test('the umpire releases a claim before the first point; the owner deletes any claim with its points', () => {
	const { c, commits } = setup({ match: matchDocument() });
	c.releaseCourt_({ matchId: 'm1' }, { user: user('member@gmail.com'), config });
	assert.deepEqual(commits[0].map((write) => write.delete.split('/').slice(-2).join('/')), [
		'scoreSlots/2099-07-01_3_18', 'scoreSlots/2099-07-01_3_19', 'people/contacts', 'scoreMatches/m1',
	]);
	assert.equal(commits[0][3].currentDocument.updateTime, '2027-07-01T12:00:00Z');
	assert.throws(() => c.releaseCourt_({ matchId: 'm1' }, { user: user('other@gmail.com'), config }), /Only the umpire/);

	const started = setup({ match: matchDocument({ pointCount: { integerValue: '12' } }) });
	assert.throws(() => started.c.releaseCourt_({ matchId: 'm1' }, { user: user('member@gmail.com'), config }), /has started/);
	started.c.releaseCourt_({ matchId: 'm1' }, { user: user(OWNER), config });
	assert.equal(started.commits[0].length, 2);
	assert.equal(started.commits[1].length, 4);
});

test('only the owner changes the umpire email or the hours, adding or removing slots', () => {
	const { c, commits } = setup({ match: matchDocument() });
	assert.throws(() => c.changeCourtClaim_({ matchId: 'm1', hours: 3 }, { user: user('member@gmail.com'), config }), /Only the club can change/);
	c.changeCourtClaim_({ matchId: 'm1', hours: 4, umpireEmail: ' New.Umpire@Gmail.com ' }, { user: user(OWNER), config });
	const writes = commits[0];
	assert.deepEqual(writes.slice(0, 2).map((write) => write.update.name.split('/').pop()), ['2099-07-01_3_20', '2099-07-01_3_21']);
	const update = writes[2];
	assert.equal(update.update.fields.umpireEmail.stringValue, 'new.umpire@gmail.com');
	assert.equal(update.update.fields.hours.integerValue, '4');
	assert.equal(update.update.fields.endsAt.timestampValue, '2099-07-02T02:00:00.000Z');
	assert.deepEqual([...update.updateMask.fieldPaths].sort(), ['endsAt', 'hours', 'umpireEmail', 'umpireName', 'updatedAt']);

	const shorter = setup({ match: matchDocument() });
	shorter.c.changeCourtClaim_({ matchId: 'm1', hours: 1 }, { user: user(OWNER), config });
	assert.equal(shorter.commits[0][0].delete.split('/').pop(), '2099-07-01_3_19');
	assert.throws(() => shorter.c.changeCourtClaim_({ matchId: 'm1', hours: 5 }, { user: user(OWNER), config }), /1 to 4/);
});

const emailTo = (...values) => ({ arrayValue: { values: values.map((value) => ({ stringValue: value })) } });
const finishedMatch = (fields = {}) => matchDocument({
	status: { stringValue: 'finished' },
	sideA: { stringValue: 'Alex <Chen>' },
	sideB: { stringValue: 'Sam' },
	format: { stringValue: 'one' },
	points: { stringValue: 'AAAA'.repeat(5) + 'BBBB' + 'AAAA' },
	umpireName: { stringValue: 'Pat Lee' },
	emailTo: emailTo('umpire', 'A', 'B'),
	startedAt: { timestampValue: '2099-07-01T22:00:00Z' },
	finishedAt: { timestampValue: '2099-07-01T23:05:00Z' },
	...fields,
});
const contactFields = {
	emailsA: emailTo('member@gmail.com'),
	emailsB: emailTo('sam@gmail.com', 'kim@gmail.com'),
};

test('the umpire queues the result email of a finished match; the owner can too', () => {
	const { c, commits } = setup({ match: finishedMatch() });
	assert.equal(c.queueMatchResult_({ matchId: 'm1' }, { user: user('member@gmail.com'), config }).queued, true);
	assert.equal(commits[0][0].update.fields.resultEmail.stringValue, 'queued');
	assert.deepEqual([...commits[0][0].updateMask.fieldPaths], ['resultEmail']);
	assert.throws(() => c.queueMatchResult_({ matchId: 'm1' }, { user: user('viewer@gmail.com'), config }), /Only the umpire/);
	c.queueMatchResult_({ matchId: 'm1' }, { user: user(OWNER), config });

	const live = setup({ match: finishedMatch({ status: { stringValue: 'live' } }) });
	assert.equal(live.c.queueMatchResult_({ matchId: 'm1' }, { user: user('member@gmail.com'), config }).queued, false);
	const nobody = setup({ match: finishedMatch({ emailTo: emailTo() }) });
	assert.equal(nobody.c.queueMatchResult_({ matchId: 'm1' }, { user: user('member@gmail.com'), config }).queued, false);
	const already = setup({ match: finishedMatch({ resultEmail: { stringValue: 'queued' } }) });
	already.c.queueMatchResult_({ matchId: 'm1' }, { user: user('member@gmail.com'), config });
	// Finishing again after an undo doesn't email everyone a second time.
	const sent = setup({ match: finishedMatch({ resultEmail: { stringValue: 'sent' } }) });
	assert.equal(sent.c.queueMatchResult_({ matchId: 'm1' }, { user: user('member@gmail.com'), config }).queued, false);
	assert.equal(already.commits.length + sent.commits.length + live.commits.length, 0);
});

test('result emails wait 10 minutes, go once to each picked person, and are dropped if play resumed', () => {
	const { c, commits, emails } = setup({ contacts: contactFields });
	const api = c.scoreApi_('cvtc-apps');
	const match = c.scoreMatchFromDocument_(finishedMatch());
	assert.equal(c.sendScoreResult_(api, match, new Date('2099-07-01T23:12:00Z')), 0);
	assert.equal(commits.length, 0);

	assert.equal(c.sendScoreResult_(api, match, new Date('2099-07-01T23:16:00Z')), 3);
	assert.equal(commits[0][0].update.fields.resultEmail.stringValue, 'sent');
	assert.equal(commits[0][0].currentDocument.updateTime, '2027-07-01T12:00:00Z');
	// The umpire also played on side A, so they get one email; each person gets their own.
	assert.deepEqual(emails.map((email) => email.to), ['member@gmail.com', 'sam@gmail.com', 'kim@gmail.com']);
	const [email] = emails;
	assert.equal(email.subject, 'Match result: Alex <Chen> def. Sam 6-1');
	assert.match(email.body, /^Alex <Chen> def\. Sam: 6-1\n\nCourt: 3\nDate: Wednesday, July 1, 2099\nTime: 6 pm – 8 pm\nFormat: One set to 6\nUmpire: Pat Lee\nMatch time: 1 h 5 min/);
	assert.match(email.body, /https:\/\/go\.cityviewtennis\.ca\/scorekeeper\/\?match=m1/);
	assert.match(email.htmlBody, /background:#1c1c1e/);
	assert.match(email.htmlBody, /Alex &lt;Chen&gt; ✓/);
	assert.match(email.htmlBody, /Alex &lt;Chen&gt; wins/);
	assert.doesNotMatch(email.htmlBody, /<Chen>/);

	const picky = setup({ contacts: contactFields });
	picky.c.sendScoreResult_(picky.c.scoreApi_('cvtc-apps'), picky.c.scoreMatchFromDocument_(finishedMatch({ emailTo: emailTo('B') })), new Date('2099-07-02T00:00:00Z'));
	assert.deepEqual(picky.emails.map((email) => email.to), ['sam@gmail.com', 'kim@gmail.com']);

	const resumed = setup();
	resumed.c.sendScoreResult_(resumed.c.scoreApi_('cvtc-apps'), resumed.c.scoreMatchFromDocument_(finishedMatch({ status: { stringValue: 'live' } })), new Date('2099-07-02T00:00:00Z'));
	assert.deepEqual(resumed.commits[0][0].update.fields.resultEmail, { nullValue: null });
	assert.equal(resumed.emails.length, 0);

	// Another run already claimed it: the precondition fails and nothing is sent twice.
	const raced = setup({ conflict: true, contacts: contactFields });
	raced.c.sendScoreResult_(raced.c.scoreApi_('cvtc-apps'), raced.c.scoreMatchFromDocument_(finishedMatch()), new Date('2099-07-02T00:00:00Z'));
	assert.equal(raced.emails.length, 0);

	// A failed lookup leaves it queued for the next run.
	const flaky = setup({ contacts: 'error' });
	assert.throws(() => flaky.c.sendScoreResult_(flaky.c.scoreApi_('cvtc-apps'), flaky.c.scoreMatchFromDocument_(finishedMatch()), new Date('2099-07-02T00:00:00Z')), /503/);
	assert.equal(flaky.commits.length, 0);
});

test('a match ended early says so, and the backend scoring rules match the Scorekeeper page', async () => {
	const { c } = setup();
	const message = c.scoreResultEmail_(c.scoreMatchFromDocument_(finishedMatch({ points: { stringValue: 'AAAABBBB' } })));
	assert.equal(message.subject, 'Match result: Alex <Chen> vs Sam, ended early 1-1');
	assert.match(message.htmlBody, />Ended</);
	const { readScoreRules } = await import('../scorekeeper/sync-score-gs.js');
	const { generated, current } = readScoreRules();
	assert.equal(current, generated, 'Run `npm run sync-score` after changing scorekeeper/src/score.js.');
});
