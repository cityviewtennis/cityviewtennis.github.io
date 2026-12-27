import { shiftDate, toMinutes, toTime, torontoNow } from '../../shared/toronto-time.js';

export { TIME_ZONE, shiftDate, toMinutes, toTime, torontoNow } from '../../shared/toronto-time.js';
export const MAX_BACKLOG_DAYS = 14;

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
