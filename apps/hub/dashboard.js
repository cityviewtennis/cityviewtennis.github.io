const plural = (count, one, many) => (count === 1 ? one : many);

function hours(minutes) {
	const value = Math.round((minutes / 60) * 10) / 10;
	return `${value} ${plural(value, 'hour', 'hours')}`;
}

export const TABS = ['play', 'operations', 'board'];
// Counts stay fresh this long, so switching tabs or reloading doesn't call the backend again.
export const COUNTS_TTL = 5 * 60 * 1000;

// The tab to open: a #hash link first, then the last one chosen on this device, then Play & fun.
export function pickTab({ hash = '', stored = '', board = false }) {
	const usable = (tab) => TABS.includes(tab) && (tab !== 'board' || board);
	const fromHash = hash.replace(/^#/, '');
	if (usable(fromHash)) return fromHash;
	if (usable(stored)) return stored;
	return 'play';
}

// Counts saved earlier in this browser tab, if they belong to this user and are recent enough.
export function cachedCounts(raw, uid, now) {
	try {
		const saved = JSON.parse(raw);
		if (saved?.uid === uid && now - saved.at >= 0 && now - saved.at < COUNTS_TTL && saved.result) return saved.result;
	} catch {
		// A damaged entry is treated as missing.
	}
	return null;
}

// Turns the backend counts for one area into tile statuses. A null count means that sheet couldn't be read.
export function dashboardView(result, area = 'operations') {
	const { isAdmin, emailVerified, issues, tasks, unpaidLogs, unpaidMinutes, boardItems } = result;
	const all = area === 'board' ? [boardItems] : [issues, tasks, unpaidLogs];
	const counts = all.filter(Number.isInteger);
	const partial = counts.length < all.length;
	const note = emailVerified ? '' : 'Verify your email to see tasks and issues assigned to you. Open any app to send the verification email.';
	if (!counts.length) return { tiles: [], empty: false, failed: true, partial: false, note };
	// "All caught up" only when every count loaded; a missing one could hide pending work.
	if (!partial && counts.every((count) => count === 0)) return { tiles: [], empty: true, failed: false, partial: false, note };

	const tiles = [];
	if (area === 'board') {
		if (boardItems > 0) tiles.push({ id: 'board', count: boardItems, text: `${boardItems} open board ${plural(boardItems, 'item', 'items')}`, detail: 'Led by you' });
		return { tiles, empty: false, failed: false, partial, note };
	}
	if (Number.isInteger(issues)) {
		tiles.push({
			id: 'issues', count: issues,
			text: `${issues} pending ${plural(issues, 'issue', 'issues')}`,
			detail: isAdmin ? 'Club-wide' : 'Reported by you or assigned to you',
		});
	}
	if (tasks > 0) {
		tiles.push({ id: 'tasks', count: tasks, text: `${tasks} open ${plural(tasks, 'task', 'tasks')}`, detail: isAdmin ? 'Club-wide' : 'Assigned to you' });
	}
	if (unpaidLogs > 0) {
		tiles.push({ id: 'logs', count: unpaidLogs, text: `${unpaidLogs} unpaid work ${plural(unpaidLogs, 'log', 'logs')}`, detail: hours(unpaidMinutes ?? 0) });
	}
	return { tiles, empty: false, failed: false, partial, note };
}
