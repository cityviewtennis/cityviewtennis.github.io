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

export const RATINGS_PER_MONTH = 5;
export const BLANK_COMMENTS_PER_MONTH = 2;
export const WINNERS_PER_MONTH = 6;

const torontoHour = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, hour: 'numeric', hourCycle: 'h23' });

// Matches firestore.rules: rating closes at noon Toronto time on the 6th of the next month.
export function ratingDeadline(month) {
	const [year, monthNumber] = month.split('-').map(Number);
	const daylight = new Date(Date.UTC(year, monthNumber, 6, 16));
	return Number(torontoHour.format(daylight)) === 12 ? daylight : new Date(Date.UTC(year, monthNumber, 6, 17));
}

export function isRatingOpen(month, now = new Date()) {
	return now < ratingDeadline(month);
}

export function monthLabel(month) {
	const [year, monthNumber] = month.split('-').map(Number);
	return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
		.format(new Date(Date.UTC(year, monthNumber - 1, 1)));
}

// Rated photos ranked by average stars, then by number of ratings; equal pairs are marked tied
// so the organizers can break the tie.
export function rankPhotos(photos, ratings) {
	const totals = new Map();
	for (const rating of ratings) {
		const total = totals.get(rating.photoId) ?? { sum: 0, count: 0 };
		total.sum += rating.stars;
		total.count += 1;
		totals.set(rating.photoId, total);
	}
	const ranked = photos
		.filter((photo) => totals.has(photo.id))
		.map((photo) => {
			const { sum, count } = totals.get(photo.id);
			return { ...photo, average: Math.round((sum / count) * 100) / 100, count };
		})
		.sort((a, b) => b.average - a.average || b.count - a.count);
	return ranked.map((photo, index) => ({
		...photo,
		tied: ranked.some((other, otherIndex) => otherIndex !== index
			&& other.average === photo.average && other.count === photo.count),
	}));
}
