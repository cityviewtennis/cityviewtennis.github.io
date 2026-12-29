import { keepPreviews } from '../../shared/previews.js';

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

// Same order as the server: newest main task first, then its subtasks in number order.
function compareTasks(a, b) {
	const base = (number) => number.slice(0, -3);
	if (base(a.number) !== base(b.number)) return base(b.number).localeCompare(base(a.number));
	return a.number.localeCompare(b.number);
}

// Adds a saved task to the list or replaces its old copy, keeping the shown photo previews and notes.
export function mergeTask(tasks, task) {
	const previous = tasks.find((existing) => existing.number === task.number);
	const others = tasks.filter((existing) => existing !== previous);
	const merged = { ...keepPreviews(task, previous), notes: task.notes ?? previous?.notes ?? [] };
	return [...others, merged].sort(compareTasks);
}
