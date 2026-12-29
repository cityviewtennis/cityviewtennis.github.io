const plural = (count, one, many) => (count === 1 ? one : many);

function hours(minutes) {
	const value = Math.round((minutes / 60) * 10) / 10;
	return `${value} ${plural(value, 'hour', 'hours')}`;
}

// Turns the backend counts into tiles. A null count means that sheet couldn't be read.
export function dashboardView(result) {
	const { isAdmin, emailVerified, issues, tasks, unpaidLogs, unpaidMinutes, boardMember, boardItems } = result;
	// The board count only exists for board members.
	const all = [issues, tasks, unpaidLogs, ...(boardMember ? [boardItems] : [])];
	const counts = all.filter(Number.isInteger);
	const partial = counts.length < all.length;
	const note = emailVerified ? '' : 'Verify your email to see tasks and issues assigned to you. Open any app to send the verification email.';
	if (!counts.length) return { tiles: [], empty: false, failed: true, partial: false, note };
	// "All caught up" only when every count loaded; a missing one could hide pending work.
	if (!partial && counts.every((count) => count === 0)) return { tiles: [], empty: true, failed: false, partial: false, note };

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
	if (boardMember && boardItems > 0) {
		tiles.push({ id: 'board', count: boardItems, label: `Your open board ${plural(boardItems, 'item', 'items')}`, detail: 'Board Projects' });
	}
	for (const tile of tiles) tile.label = tile.label.charAt(0).toUpperCase() + tile.label.slice(1);
	return { tiles, empty: false, failed: false, partial, note };
}
