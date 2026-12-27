import { shiftDate, toMinutes, torontoNow } from '../../shared/toronto-time.js';

export const ISSUE_BACKLOG_DAYS = 14;

function isFuture(date, time, now) {
	return date > now.date || (date === now.date && toMinutes(time) > now.minutes);
}

export function checkReportedOn({ date, time }, now = torontoNow()) {
	if (!date || toMinutes(time) === null) return 'Enter the date and time of the issue.';
	if (isFuture(date, time, now)) return 'The reported date and time can’t be in the future.';
	if (date < shiftDate(now.date, -ISSUE_BACKLOG_DAYS)) return `You can report issues from the last ${ISSUE_BACKLOG_DAYS} days only.`;
	return null;
}

// reportedOn is the stored "yyyy-MM-dd HH:mm" value.
export function checkResolvedOn({ date, time }, reportedOn, now = torontoNow()) {
	if (!date || toMinutes(time) === null) return 'Enter the date and time the issue was resolved.';
	if (isFuture(date, time, now)) return 'The resolved date and time can’t be in the future.';
	if (`${date} ${time}` < reportedOn) return 'The resolved date and time can’t be before the reported date and time.';
	return null;
}
