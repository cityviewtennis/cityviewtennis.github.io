export const TIME_ZONE = 'America/Toronto';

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

export function formatDate(isoDate) {
	return new Intl.DateTimeFormat(undefined, {
		weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
	}).format(new Date(`${isoDate}T00:00:00Z`));
}
