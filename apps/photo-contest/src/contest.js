import { TIME_ZONE } from '../../shared/toronto-time.js';

export const MONTHLY_LIMIT = 30;
export const DISPLAY_SIZE = 2048;
export const MAX_ORIGINAL_BYTES = 30 * 1024 * 1024;

export const RETENTION = {
	contest: 'Until this contest ends',
	season: 'Until the season ends',
	winner: 'Keep in the archive only if it wins',
	archive: 'Keep in the archive until I withdraw it',
};

export const STATUS = {
	pending: 'Waiting for approval',
	approved: 'Approved',
	hidden: 'Hidden by an organizer',
	rejected: 'Not accepted',
	withdrawn: 'Withdrawn',
};

// The contest month (YYYY-MM) is the Toronto month a photo is uploaded in.
export function contestMonth(date) {
	const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit' })
		.formatToParts(date).map(({ type, value }) => [type, value]));
	return `${parts.year}-${parts.month}`;
}

export function fitWithin(width, height, max) {
	const scale = Math.min(1, max / Math.max(width, height));
	return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function uploadsLeft(count) {
	return Math.max(0, MONTHLY_LIMIT - (Number(count) || 0));
}

// Newest first; records written in this session may not have a server time yet.
export function newestFirst(photos) {
	return [...photos].sort((a, b) => (b.createdAt?.toMillis?.() ?? Infinity) - (a.createdAt?.toMillis?.() ?? Infinity));
}
