import assert from 'node:assert/strict';
import { createContext } from 'node:vm';
import test from 'node:test';
import { loadAppsScript } from './load-apps-script.js';

function setup(members) {
	const cache = new Map();
	const lookups = [];
	const context = createContext({
		console: { error() {} },
		CacheService: {
			getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }),
		},
		GroupsApp: {
			getGroupByEmail: () => ({
				hasUser: (email) => {
					lookups.push(email);
					if (email.endsWith('@example.test')) throw new Error(`Invalid email: ${email}`);
					if (email === 'down@gmail.com') throw new Error('Service invoked too many times');
					return members.includes(email);
				},
			}),
		},
	});
	loadAppsScript(context);
	return { c: context, lookups };
}

const user = (email, emailVerified = true) => ({ email, emailVerified });

test('photo uploads require a verified email in the members group, cached per Google account', () => {
	const { c, lookups } = setup(['past.member@gmail.com']);
	assert.equal(c.isPhotoMember_(user('Past.Member@gmail.com')), true);
	assert.equal(c.isPhotoMember_(user('pastmember+club@gmail.com')), true);
	assert.deepEqual(lookups, ['past.member@gmail.com']);
	assert.equal(c.isPhotoMember_(user('past.member@gmail.com', false)), false);
	assert.equal(c.isPhotoMember_(user('stranger@gmail.com')), false);
	assert.equal(c.isPhotoMember_(user('no-account@example.test')), false);
	assert.deepEqual(
		{ ...c.photoContestActions_().checkPhotoMember({}, { user: user('stranger@gmail.com') }) },
		{ member: false, groupEmail: 'cityviewmembers@googlegroups.com' },
	);
	assert.throws(() => c.isPhotoMember_(user('down@gmail.com')), /too many times/);
});

test('photo files are removed when the uploader’s retention choice says so', () => {
	const { c } = setup([]);
	const photo = (id, retention, month = '2026-11', status = 'approved', extra = {}) => ({ id, retention, month, status, updatedAt: '2026-12-01T12:00:00Z', ...extra });
	const due = (photos, winners, now) => c.photosDueForRemoval_(photos, winners, new Date(now)).map(({ photo: p, status }) => `${p.id}:${status}`);
	const photos = [
		photo('contest', 'contest'),
		photo('season', 'season'),
		photo('december', 'season', '2026-12'),
		photo('won', 'winner'),
		photo('lost', 'winner'),
		photo('archive', 'archive'),
		photo('pending', 'contest', '2026-11', 'pending'),
		photo('rejected', 'archive', '2026-11', 'rejected'),
		photo('voted', 'archive', '2026-11', 'rejected', { rejectedAt: '2026-12-01T12:00:00Z', updatedAt: '2026-12-20T12:00:00Z' }),
		photo('withdrawn', 'archive', '2026-11', 'withdrawn'),
		photo('done', 'contest', '2026-11', 'removed', { removedAt: '2026-12-02T00:00:00Z' }),
	];
	// November rating closes at noon on Dec 6 (17:00Z); contest photos stay 30 days more, to Jan 5.
	assert.deepEqual(due(photos, {}, '2026-12-02T00:00:00Z'), ['withdrawn:withdrawn']);
	assert.deepEqual(due(photos, {}, '2026-12-31T12:00:00Z'), ['rejected:rejected', 'voted:rejected', 'withdrawn:withdrawn']);
	assert.deepEqual(due(photos, {}, '2027-01-05T04:59:00Z'), ['rejected:rejected', 'voted:rejected', 'withdrawn:withdrawn']);
	assert.deepEqual(due(photos, {}, '2027-01-05T17:00:00Z'), [
		'contest:removed', 'season:removed', 'pending:removed', 'rejected:rejected', 'voted:rejected', 'withdrawn:withdrawn',
	]);
	// "Only if it wins" waits for the month's winners to be published.
	assert.deepEqual(due(photos, { '2026-11': ['won'] }, '2027-01-05T17:00:00Z').filter((id) => /won|lost/.test(id)), ['lost:removed']);
	// December photos belong to the next season, which ends on November 30.
	assert.equal(c.photoRemovalDate_(photo('december', 'season', '2026-12'), {}).toISOString(), '2027-12-01T05:00:00.000Z');
	assert.equal(c.photoRemovalDate_(photo('july', 'season', '2027-07'), {}).toISOString(), '2027-12-01T05:00:00.000Z');
	assert.equal(c.photoRemovalDate_(photo('archive', 'archive'), {}), null);
});

test('admins get a reminder only while photos wait for a decision', () => {
	const { c } = setup([]);
	const photo = (title, status, extra = {}) => ({ title, status, name: 'Ann', month: '2026-12', restoreVotes: [], ...extra });
	assert.equal(c.photoReviewEmail_([
		photo('Approved', 'approved'),
		photo('Rejected', 'rejected', { rejectedBy: 'a@gmail.com' }),
		photo('Gone', 'pending', { removedAt: '2026-12-30T00:00:00Z' }),
	]), null);
	const email = c.photoReviewEmail_([
		photo('Net', 'pending'),
		photo('Lob', 'hidden'),
		photo('Serve', 'rejected', { rejectedBy: 'a@gmail.com', restoreVotes: ['b@gmail.com'] }),
	]);
	assert.equal(email.subject, 'Photo Contest: 3 photos waiting for an admin');
	assert.match(email.body, /Waiting for approval \(1\):\n- "Net" by Ann \(2026-12\)/);
	assert.match(email.body, /Hidden while under review \(1\):\n- "Lob"/);
	assert.match(email.body, /"Serve" by Ann \(2026-12\): rejected by a@gmail.com, b@gmail.com voted to restore/);
	assert.match(email.body, /https:\/\/go\.cityviewtennis\.ca\/photo-contest\//);
});
