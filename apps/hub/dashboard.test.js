import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardView } from './dashboard.js';

const base = { isAdmin: false, emailVerified: true, issues: 0, tasks: 0, unpaidLogs: 0, unpaidMinutes: 0 };

test('shows pending issues, plus tasks and unpaid logs only when there are some', () => {
	const view = dashboardView({ ...base, issues: 1, unpaidLogs: 2, unpaidMinutes: 135 });
	assert.deepEqual(view.tiles.map(({ id, count, label, detail }) => [id, count, label, detail]), [
		['issues', 1, 'Your pending issue', 'Reported by you or assigned to you'],
		['logs', 2, 'Unpaid work logs', '2.3 hours'],
	]);
	assert.equal(view.empty, false);

	const admin = dashboardView({ ...base, isAdmin: true, tasks: 3 });
	assert.deepEqual(admin.tiles.map(({ label, count }) => [label, count]), [['Pending issues', 0], ['Open tasks', 3]]);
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

test('board members see their open board items; others never get a board tile', () => {
	const member = dashboardView({ ...base, boardMember: true, boardItems: 2 });
	assert.deepEqual(member.tiles.map(({ id, label }) => [id, label]), [['issues', 'Your pending issues'], ['board', 'Your open board items']]);
	assert.equal(dashboardView({ ...base, boardMember: true, boardItems: 0 }).empty, true);
	assert.equal(dashboardView({ ...base, boardMember: true, boardItems: null }).partial, true);
	assert.equal(dashboardView({ ...base, boardItems: 5 }).empty, true);
});
