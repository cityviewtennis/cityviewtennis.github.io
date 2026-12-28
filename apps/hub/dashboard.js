const plural = (count, one, many) => (count === 1 ? one : many);

function hours(minutes) {
	const value = Math.round((minutes / 60) * 10) / 10;
	return `${value} ${plural(value, 'hour', 'hours')}`;
}

// Turns the backend counts into tiles. A null count means that sheet couldn't be read.
export function dashboardView(result) {
	const { isAdmin, emailVerified, issues, tasks, unpaidLogs, unpaidMinutes } = result;
	const counts = [issues, tasks, unpaidLogs].filter((count) => count !== null && count !== undefined);
	const note = emailVerified ? '' : 'Verify your email to see tasks and issues assigned to you. Open any app to send the verification email.';
	if (!counts.length) return { tiles: [], empty: false, failed: true, note };
	if (counts.every((count) => count === 0)) return { tiles: [], empty: true, failed: false, note };

	const tiles = [];
	if (Number.isInteger(issues)) {
		tiles.push({
			id: 'issues', count: issues,
			label: `${isAdmin ? '' : 'Your '}pending ${plural(issues, 'issue', 'issues')}`,
			detail: isAdmin ? 'Club-wide' : 'Reported by you or assigned to you',
		});
	}
	if (tasks > 0) {
		tiles.push({
			id: 'tasks', count: tasks,
			label: `${isAdmin ? '' : 'Your '}open ${plural(tasks, 'task', 'tasks')}`,
			detail: isAdmin ? 'Club-wide' : 'Assigned to you',
		});
	}
	if (unpaidLogs > 0) {
		tiles.push({
			id: 'logs', count: unpaidLogs,
			label: `Unpaid work ${plural(unpaidLogs, 'log', 'logs')}`,
			detail: hours(unpaidMinutes ?? 0),
		});
	}
	for (const tile of tiles) tile.label = tile.label.charAt(0).toUpperCase() + tile.label.slice(1);
	return { tiles, empty: false, failed: false, note };
}
