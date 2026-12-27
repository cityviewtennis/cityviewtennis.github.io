// Groups tasks (already sorted newest main task first, subtasks after their main task)
// into { task, subtasks }. A subtask whose main task isn't in the list stands alone.
export function nestTasks(tasks) {
	const groups = [];
	const mains = new Map();
	for (const task of tasks) {
		const group = task.parent && mains.get(task.parent);
		if (group) {
			group.subtasks.push(task);
		} else {
			const newGroup = { task, subtasks: [] };
			groups.push(newGroup);
			if (!task.parent) mains.set(task.number, newGroup);
		}
	}
	return groups;
}

export function issueLabel(issue) {
	return issue.summary ? `${issue.number} · ${issue.summary}` : issue.number;
}

export function checkTaskDates({ estStartDate, estStartTime, estCompleteDate }) {
	if (!estStartDate) return 'Enter the estimated start date.';
	if (estStartTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(estStartTime)) return 'Enter a valid start time, or leave it blank.';
	if (!estCompleteDate) return 'Enter the estimated complete date.';
	if (estCompleteDate < estStartDate) return 'The estimated complete date can’t be before the start date.';
	return null;
}
