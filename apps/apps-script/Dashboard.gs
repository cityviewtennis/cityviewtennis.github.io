// Counts for the Operations Hub. Each count is null when its sheet can't be read, so one problem doesn't hide the rest.
function dashboardActions_() {
	return { dashboard: (request, { user, config }) => dashboard_(user, config) };
}

function dashboardCount_(label, count) {
	try {
		return count();
	} catch (error) {
		console.error(`Dashboard: could not count ${label}.`, error?.stack || String(error));
		return null;
	}
}

function dashboard_(user, config) {
	const viewer = viewer_(user, config);
	const issues = dashboardCount_('issues', () => {
		if (!config.issuesSpreadsheetId) return null;
		return issueRows_(issuesSpreadsheet_(config)).filter(({ closed, values }) => !closed
			&& LINKABLE_ISSUE_STATUSES.includes(String(values[ISSUE.status]))
			&& (viewer.admin || values[ISSUE.reporterUid] === viewer.uid || isAssignee_(values, viewer))).length;
	});
	const tasks = dashboardCount_('tasks', () => {
		if (!config.tasksSpreadsheetId) return null;
		return taskRows_(tasksSpreadsheet_(config)).filter(({ values }) => !TASK_FINAL_STATUSES.includes(String(values[TASK.status] ?? ''))
			&& (viewer.admin || isTaskAssignee_(values, viewer))).length;
	});
	const unpaid = dashboardCount_('work logs', () => {
		if (!config.spreadsheetId) return null;
		const rows = allRows_(SpreadsheetApp.openById(config.spreadsheetId))
			.filter(({ values }) => values[LOG.uid] === user.localId && awaitingPayment_(values));
		return { count: rows.length, minutes: rows.reduce((sum, { values }) => sum + (Number(values[LOG.minutes]) || 0), 0) };
	});
	// Only board members learn that Board Projects exists; for them, count open items they own.
	let boardMember = false;
	try {
		boardMember = isBoardMember_(user, config);
	} catch (error) {
		console.error('Dashboard: could not read the board members.', error?.stack || String(error));
	}
	const board = boardMember ? dashboardCount_('board items', () => boardItemRows_(boardSpreadsheet_(config))
		.filter(({ values }) => !BOARD_FINAL_STATUSES.includes(String(values[ITEM.status] ?? ''))
			&& sameEmail_(values[ITEM.owner], viewer.email)).length) : null;
	return {
		isAdmin: viewer.admin,
		emailVerified: Boolean(viewer.email),
		issues,
		tasks,
		unpaidLogs: unpaid?.count ?? null,
		unpaidMinutes: unpaid?.minutes ?? null,
		...(boardMember ? { boardMember, boardItems: board } : {}),
	};
}
