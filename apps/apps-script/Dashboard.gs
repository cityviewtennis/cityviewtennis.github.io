// Counts for the Club Hub. Each count is null when its sheet can't be read, so one problem doesn't hide the rest.
// The Hub asks for one area at a time ('operations' or 'board'); no area returns every count.
function dashboardActions_() {
	return {
		dashboard: (request, { user, config }) => {
			const area = request.area ?? '';
			if (!['', 'operations', 'board'].includes(area)) throw new UserError('Unknown dashboard area.');
			return dashboard_(user, config, area);
		},
	};
}

function dashboardCount_(label, count) {
	try {
		return count();
	} catch (error) {
		console.error(`Dashboard: could not count ${label}.`, error?.stack || String(error));
		return null;
	}
}

function dashboard_(user, config, area = '') {
	const viewer = viewer_(user, config);
	const operations = area !== 'board';
	const issues = operations && dashboardCount_('issues', () => {
		if (!config.issuesSpreadsheetId) return null;
		return issueRows_(issuesSpreadsheet_(config)).filter(({ closed, values }) => !closed
			&& LINKABLE_ISSUE_STATUSES.includes(String(values[ISSUE.status]))
			&& (viewer.admin || values[ISSUE.reporterUid] === viewer.uid || isAssignee_(values, viewer))).length;
	});
	const tasks = operations && dashboardCount_('tasks', () => {
		if (!config.tasksSpreadsheetId) return null;
		return taskRows_(tasksSpreadsheet_(config)).filter(({ values }) => !TASK_FINAL_STATUSES.includes(String(values[TASK.status] ?? ''))
			&& (viewer.admin || isTaskAssignee_(values, viewer))).length;
	});
	const unpaid = operations && dashboardCount_('work logs', () => {
		if (!config.spreadsheetId) return null;
		const rows = allRows_(SpreadsheetApp.openById(config.spreadsheetId))
			.filter(({ values }) => values[LOG.uid] === user.localId && awaitingPayment_(values));
		return { count: rows.length, minutes: rows.reduce((sum, { values }) => sum + (Number(values[LOG.minutes]) || 0), 0) };
	});
	// Only board members learn that Board Projects exists; for them, count open items they own.
	// The operations area only reports membership, so the Hub can show the Board tab.
	let boardMember = false;
	try {
		boardMember = isBoardMember_(user, config);
	} catch (error) {
		console.error('Dashboard: could not read the board members.', error?.stack || String(error));
	}
	const board = boardMember && area !== 'operations' ? dashboardCount_('board items', () => boardItemRows_(boardSpreadsheet_(config))
		.filter(({ values }) => !BOARD_FINAL_STATUSES.includes(String(values[ITEM.status] ?? ''))
			&& sameEmail_(values[ITEM.owner], viewer.email)).length) : null;
	return {
		isAdmin: viewer.admin,
		emailVerified: Boolean(viewer.email),
		...(operations ? { issues, tasks, unpaidLogs: unpaid?.count ?? null, unpaidMinutes: unpaid?.minutes ?? null } : {}),
		...(boardMember ? { boardMember } : {}),
		...(boardMember && area !== 'operations' ? { boardItems: board } : {}),
	};
}
