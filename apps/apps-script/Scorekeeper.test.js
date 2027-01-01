import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

const OWNER = 'cityviewtennis@gmail.com';

function setup({ members = ['member@gmail.com'], conflict = false, match = null, claimed = [] } = {}) {
	const commits = [];
	const queries = [];
	const events = [];
	const context = createContext({
		console: { error() {}, log() {} },
		LockService: { getScriptLock: () => ({ waitLock: () => events.push('lock'), releaseLock: () => events.push('unlock') }) },
		CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
		GroupsApp: { getGroupByEmail: () => ({ hasUser: (email) => members.includes(email) }) },
		ScriptApp: { getOAuthToken: () => 'token' },
		Utilities: {
			getUuid: () => 'abcdef12-3456-7890-abcd-ef1234567890',
			formatDate: (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto' }).format(date),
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
					queries.push(JSON.parse(options.payload).structuredQuery);
					return { getResponseCode: () => 200, getContentText: () => JSON.stringify(claimed.map((hours) => ({ document: { fields: { hours: { integerValue: String(hours) } } } }))) };
				}
				if (url.includes('/points?')) {
					return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ documents: [{ name: 'x/points/1' }, { name: 'x/points/2' }] }) };
				}
				return { getResponseCode: () => 200, getContentText: () => JSON.stringify(match) };
			},
		},
	});
	loadAppsScript(context);
	return { c: context, commits, queries, events };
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
		'scoreSlots/2099-07-01_3_18', 'scoreSlots/2099-07-01_3_19', 'scoreMatches/m1',
	]);
	assert.equal(commits[0][2].currentDocument.updateTime, '2027-07-01T12:00:00Z');
	assert.throws(() => c.releaseCourt_({ matchId: 'm1' }, { user: user('other@gmail.com'), config }), /Only the umpire/);

	const started = setup({ match: matchDocument({ pointCount: { integerValue: '12' } }) });
	assert.throws(() => started.c.releaseCourt_({ matchId: 'm1' }, { user: user('member@gmail.com'), config }), /has started/);
	started.c.releaseCourt_({ matchId: 'm1' }, { user: user(OWNER), config });
	assert.equal(started.commits[0].length, 2);
	assert.equal(started.commits[1].length, 3);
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
