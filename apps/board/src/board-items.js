export const STATUS_LABELS = {
	NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', ON_HOLD: 'On hold', DONE: 'Done', CANCELLED: 'Cancelled',
};
export const FINISHED = ['DONE', 'CANCELLED'];

// Gantt bar colours, sharing the Task Tracker's where they mean the same.
const BAR_CLASSES = { NOT_STARTED: 'pending', IN_PROGRESS: 'started', ON_HOLD: 'onhold', DONE: 'completed', CANCELLED: 'cancelled' };

export function barClass(status) {
	return BAR_CLASSES[status] ?? 'pending';
}

// The Gantt chart reads the Task Tracker's date fields.
export function ganttItems(items) {
	return items.map((item) => ({ ...item, estStartDate: item.startDate, estCompleteDate: item.dueDate }));
}

// Finish-to-start: an item should start after each item it depends on is due.
// A cancelled dependency no longer holds anything up.
export function isLate(item, dependency) {
	return dependency.status !== 'CANCELLED' && Boolean(item.startDate) && item.startDate <= dependency.dueDate;
}

export function lateDependencies(item, items) {
	return item.dependsOn
		.map((number) => items.find((other) => other.number === number))
		.filter((dependency) => dependency && isLate(item, dependency));
}

export function linkLabel(url) {
	try {
		const { hostname, pathname } = new URL(url);
		if (hostname === 'docs.google.com') {
			if (pathname.startsWith('/document/')) return 'Google Doc';
			if (pathname.startsWith('/spreadsheets/')) return 'Google Sheet';
			if (pathname.startsWith('/presentation/')) return 'Google Slides';
			if (pathname.startsWith('/forms/')) return 'Google Form';
		}
		if (hostname === 'drive.google.com') return 'Google Drive';
		return hostname.replace(/^www\./, '');
	} catch {
		return 'Link';
	}
}

export function parseLinks(text) {
	return text.split(/\s+/).map((link) => link.trim()).filter(Boolean);
}
