import assert from 'node:assert/strict';
import test from 'node:test';
import { COUNTS_TTL, cachedCounts, dashboardView, pickTab } from './dashboard.js';

const base = { isAdmin: false, emailVerified: true, issues: 0, tasks: 0, unpaidLogs: 0, unpaidMinutes: 0 };

test('shows pending issues, plus tasks and unpaid logs only when there are some', () => {
	const view = dashboardView({ ...base, issues: 1, unpaidLogs: 2, unpaidMinutes: 135 });
	assert.deepEqual(view.tiles.map(({ id, count, text, detail }) => [id, count, text, detail]), [
		['issues', 1, '1 pending issue', 'Reported by you or assigned to you'],
		['logs', 2, '2 unpaid work logs', '2.3 hours'],
	]);
	assert.equal(view.empty, false);

	const admin = dashboardView({ ...base, isAdmin: true, tasks: 3 });
	assert.deepEqual(admin.tiles.map(({ text, detail }) => [text, detail]), [['0 pending issues', 'Club-wide'], ['3 open tasks', 'Club-wide']]);
});

test('all zero shows the explanation; nothing readable reports a failure', () => {
	assert.deepEqual(dashboardView(base), { tiles: [], empty: true, failed: false, partial: false, note: '' });
	const failed = dashboardView({ ...base, issues: null, tasks: null, unpaidLogs: null, emailVerified: false });
	assert.equal(failed.failed, true);
	assert.match(failed.note, /Verify your email/);
});

test('an unreadable count is never reported as all caught up', () => {
	const noIssues = dashboardView({ ...base, issues: null });
	assert.deepEqual([noIssues.empty, noIssues.failed, noIssues.partial, noIssues.tiles.length], [false, false, true, 0]);
	const noLogs = dashboardView({ ...base, unpaidLogs: undefined });
	assert.deepEqual([noLogs.empty, noLogs.partial, noLogs.tiles.map(({ id }) => id)], [false, true, ['issues']]);
});

test('the board area counts only open board items', () => {
	const board = { emailVerified: true, boardMember: true };
	assert.deepEqual(dashboardView({ ...board, boardItems: 2 }, 'board').tiles.map(({ id, text }) => [id, text]), [['board', '2 open board items']]);
	assert.equal(dashboardView({ ...board, boardItems: 0 }, 'board').empty, true);
	assert.equal(dashboardView({ ...board, boardItems: null }, 'board').failed, true);
	assert.equal(dashboardView({ ...base, boardMember: true }).tiles.some(({ id }) => id === 'board'), false);
});

test('picks the tab from the link, then this device, and shows Board only to board members', () => {
	assert.equal(pickTab({}), 'play');
	assert.equal(pickTab({ stored: 'operations' }), 'operations');
	assert.equal(pickTab({ hash: '#operations', stored: 'play' }), 'operations');
	assert.equal(pickTab({ hash: '#board', stored: 'operations' }), 'operations');
	assert.equal(pickTab({ hash: '#board', board: true }), 'board');
	assert.equal(pickTab({ stored: 'nonsense' }), 'play');
});

test('reuses counts only for the same user within five minutes', () => {
	const raw = JSON.stringify({ uid: 'u1', at: 1000, result: { issues: 1 } });
	assert.deepEqual(cachedCounts(raw, 'u1', 1000 + COUNTS_TTL - 1), { issues: 1 });
	assert.equal(cachedCounts(raw, 'u1', 1000 + COUNTS_TTL), null);
	assert.equal(cachedCounts(raw, 'u2', 1001), null);
	assert.equal(cachedCounts('not json', 'u1', 1001), null);
	assert.equal(cachedCounts(null, 'u1', 1001), null);
});
