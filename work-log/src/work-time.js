export const TIME_ZONE = 'America/Toronto';
export const MAX_BACKLOG_DAYS = 14;

export function torontoNow(date = new Date()) {
	const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: TIME_ZONE,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).formatToParts(date).map(({ type, value }) => [type, value]));
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		minutes: Number(parts.hour) * 60 + Number(parts.minute),
	};
}

export function shiftDate(isoDate, days) {
	return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

export function toMinutes(time) {
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '')) return null;
	return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function toTime(minutes) {
	return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function roundToFive(time) {
	const minutes = toMinutes(time);
	if (minutes === null) return '';
	return toTime(Math.min(Math.round(minutes / 5) * 5, 23 * 60 + 55));
}

export function formatDuration(minutes) {
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (!hours) return `${rest} min`;
	return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function checkShift({ workDate, startTime, endTime }, now = torontoNow()) {
	if (!workDate) return 'Choose a date.';
	if (workDate > now.date) return 'The date can’t be in the future.';
	if (workDate < shiftDate(now.date, -MAX_BACKLOG_DAYS)) return `You can log work from the last ${MAX_BACKLOG_DAYS} days only.`;
	const start = toMinutes(startTime);
	const end = toMinutes(endTime);
	if (start === null || end === null) return 'Enter start and end times.';
	if (end <= start) return 'End time must be after start time.';
	if (workDate === now.date && end > now.minutes) return 'End time can’t be in the future.';
	return null;
}
