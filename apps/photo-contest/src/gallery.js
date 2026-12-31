import {
	collection, doc, getDoc, getDocs, query, serverTimestamp, setDoc, where, writeBatch,
} from 'firebase/firestore/lite';
import { element, setMessage } from '../../shared/dom.js';
import { formatDate } from '../../shared/toronto-time.js';
import {
	BLANK_COMMENTS_PER_MONTH, RATINGS_PER_MONTH, WINNERS_PER_MONTH, isRatingOpen, monthLabel, newestFirst, rankPhotos,
	ratingDeadline,
} from './contest.js';
import { db } from './data.js';
import { displayUrl, photoImage } from './display.js';

const galleryCard = document.querySelector('#gallery-card');
const gallery = document.querySelector('#gallery');
const galleryEmpty = document.querySelector('#gallery-empty');
const ratingSummary = document.querySelector('#rating-summary');
const resultsCard = document.querySelector('#results-card');
const resultsBox = document.querySelector('#results');
const standingsCard = document.querySelector('#standings-card');
const standingsMonth = document.querySelector('#standings-month');
const standingsNote = document.querySelector('#standings-note');
const standingsList = document.querySelector('#standings');
const publishButton = document.querySelector('#publish-button');
const standingsMessage = document.querySelector('#standings-message');
const dialog = document.querySelector('#rate-dialog');
const rateForm = document.querySelector('#rate-form');
const rateTitle = document.querySelector('#rate-title');
const rateImage = document.querySelector('#rate-image');
const rateStars = document.querySelector('#rate-stars');
const rateComment = document.querySelector('#rate-comment');
const rateHint = document.querySelector('#rate-hint');
const rateMessage = document.querySelector('#rate-message');
const rateSave = document.querySelector('#rate-save');

let state = null;

const toData = (snapshot) => ({ id: snapshot.id, ...snapshot.data() });
// The rating deadline is 00:00 on the 6th, so the last full day to rate is the 5th.
const lastRatingDay = (month) => formatDate(new Date(ratingDeadline(month) - 86400000).toISOString().slice(0, 10));

for (let stars = 1; stars <= 5; stars += 1) {
	const label = element('label');
	const input = element('input');
	input.type = 'radio';
	input.name = 'stars';
	input.value = String(stars);
	input.setAttribute('aria-label', `${stars} star${stars > 1 ? 's' : ''}`);
	label.append(input, element('span', '', '★'));
	rateStars.append(label);
}

function showStars(value) {
	for (const span of rateStars.querySelectorAll('span')) {
		span.classList.toggle('on', Number(span.previousSibling.value) <= value);
	}
}

rateStars.addEventListener('change', (event) => showStars(Number(event.target.value)));

export function resetGallery() {
	state = null;
	galleryCard.hidden = true;
	resultsCard.hidden = true;
	standingsCard.hidden = true;
	if (dialog.open) dialog.close();
}

function counterFor(month) {
	return state.counters.get(month) ?? { count: 0, blank: 0 };
}

function renderSummary() {
	const months = [...new Set(state.photos.map((photo) => photo.month))].filter((month) => isRatingOpen(month)).sort();
	ratingSummary.textContent = months.map((month) => {
		const { count, blank } = counterFor(month);
		return `${monthLabel(month)}: you’ve rated ${count} of ${RATINGS_PER_MONTH} photos`
			+ `${blank ? ` (${blank} without a comment)` : ''}; rating is open through ${lastRatingDay(month)}.`;
	}).join(' ');
}

function galleryItem(photo) {
	const item = element('li');
	const figure = element('figure');
	const link = element('a');
	link.target = '_blank';
	link.rel = 'noopener';
	link.append(photoImage(photo, ''));
	displayUrl(photo).then((url) => { if (url) link.href = url; });
	figure.append(link, element('figcaption', '', `${photo.title} · ${photo.name}`));
	item.append(figure);
	const mine = state.myRatings.get(photo.id);
	if (photo.uid === state.user.uid) {
		item.append(element('p', 'muted small', 'Your photo'));
	} else if (isRatingOpen(photo.month)) {
		const button = element('button', `button ${mine ? 'button-secondary' : 'button-primary'} contest-rate`,
			mine ? `${'★'.repeat(mine.stars)} · Edit` : 'Rate');
		button.type = 'button';
		button.addEventListener('click', () => openRating(photo));
		item.append(button);
	} else if (mine) {
		item.append(element('p', 'muted small', `You rated ${'★'.repeat(mine.stars)}`));
	}
	return item;
}

function renderGallery() {
	gallery.replaceChildren(...state.photos.map(galleryItem));
	galleryEmpty.hidden = state.photos.length > 0;
	renderSummary();
	galleryCard.hidden = false;
}

function openRating(photo) {
	const mine = state.myRatings.get(photo.id);
	const { count, blank } = counterFor(photo.month);
	state.rating = photo;
	rateForm.reset();
	setMessage(rateMessage, '');
	rateTitle.textContent = `Rate “${photo.title}”`;
	rateImage.alt = photo.title;
	rateImage.removeAttribute('src');
	displayUrl(photo).then((url) => { if (url && state?.rating === photo) rateImage.src = url; });
	if (mine) {
		rateStars.querySelector(`input[value="${mine.stars}"]`).checked = true;
		rateComment.value = mine.comment;
	}
	showStars(mine?.stars ?? 0);
	const blanksLeft = BLANK_COMMENTS_PER_MONTH - blank + (mine && !mine.comment ? 1 : 0);
	rateHint.textContent = blanksLeft > 0
		? `Optional for ${blanksLeft} more rating${blanksLeft > 1 ? 's' : ''} this month. Ratings and comments are private.`
		: 'Required: you’ve used your ratings without a comment this month. Ratings and comments are private.';
	const full = !mine && count >= RATINGS_PER_MONTH;
	rateSave.disabled = full;
	if (full) setMessage(rateMessage, `You’ve rated ${RATINGS_PER_MONTH} photos for ${monthLabel(photo.month)}. You can still change those ratings.`, 'error');
	dialog.showModal();
}

rateForm.addEventListener('submit', async (event) => {
	if (event.submitter?.value !== 'save') return;
	event.preventDefault();
	const photo = state?.rating;
	if (!photo) return;
	const stars = Number(rateForm.elements.stars.value);
	const comment = rateComment.value.trim();
	const mine = state.myRatings.get(photo.id);
	const counter = counterFor(photo.month);
	const blank = counter.blank + (comment ? 0 : 1) - (mine && !mine.comment ? 1 : 0);
	if (!stars) {
		setMessage(rateMessage, 'Choose 1 to 5 stars.', 'error');
		return;
	}
	if (blank > BLANK_COMMENTS_PER_MONTH) {
		setMessage(rateMessage, 'Add a short comment; only two ratings a month can skip it.', 'error');
		return;
	}
	const { user } = state;
	const ratingId = `${user.uid}_${photo.id}`;
	const next = { count: counter.count + (mine ? 0 : 1), blank };
	const rating = {
		uid: user.uid, photoId: photo.id, month: photo.month, stars, comment,
		createdAt: mine ? mine.createdAt : serverTimestamp(), updatedAt: serverTimestamp(),
	};
	rateSave.disabled = true;
	setMessage(rateMessage, 'Saving…');
	try {
		const batch = writeBatch(db);
		batch.set(doc(db, 'ratingCounts', `${user.uid}_${photo.month}`), { uid: user.uid, month: photo.month, ...next, last: ratingId });
		batch.set(doc(db, 'ratings', ratingId), rating);
		await batch.commit();
		// Keep the original creation time; the server sets it only on the first save.
		const saved = await getDoc(doc(db, 'ratings', ratingId));
		state.myRatings.set(photo.id, saved.data());
		state.counters.set(photo.month, next);
		dialog.close();
		renderGallery();
	} catch (error) {
		console.error('Could not save the rating', error);
		setMessage(rateMessage, isRatingOpen(photo.month)
			? 'Your rating didn’t save. Reload the page and try again.'
			: 'Rating for this month has closed.', 'error');
	} finally {
		rateSave.disabled = false;
	}
});

function renderResults(results) {
	resultsBox.replaceChildren(...results.map((result) => {
		const section = element('section', 'stack');
		const list = element('ol', 'contest-list');
		for (const winner of result.winners) {
			const photo = { id: winner.photoId, uid: winner.uid, title: winner.title };
			const item = element('li', 'contest-item');
			const body = element('div', 'stack-sm');
			body.append(
				element('p', 'contest-title', `${winner.rank}. ${winner.title}`),
				element('p', 'muted small', winner.name),
				element('p', 'small contest-score', `★ ${winner.average.toFixed(2)} from ${winner.count} rating${winner.count > 1 ? 's' : ''}`),
			);
			item.append(photoImage(photo, 'contest-thumb', 96), body);
			list.append(item);
		}
		section.append(element('h3', '', monthLabel(result.month)), list);
		return section;
	}));
	resultsCard.hidden = results.length === 0;
}

function moveUp(index) {
	const order = state.standing;
	[order[index - 1], order[index]] = [order[index], order[index - 1]];
	renderStandings();
}

function renderStandings() {
	const month = standingsMonth.value;
	const order = state.standing;
	standingsList.replaceChildren(...order.map((photo, index) => {
		const item = element('li', 'contest-item');
		const body = element('div', 'stack-sm');
		const score = element('p', 'small contest-score', `${index + 1}. ★ ${photo.average.toFixed(2)} · ${photo.count} rating${photo.count > 1 ? 's' : ''}`);
		body.append(element('p', 'contest-title', photo.title), element('p', 'muted small', photo.name), score);
		const previous = order[index - 1];
		if (previous && previous.average === photo.average && previous.count === photo.count) {
			const row = element('div', 'contest-actions');
			const button = element('button', 'button button-ghost', 'Move up');
			button.type = 'button';
			button.addEventListener('click', () => moveUp(index));
			row.append(element('span', 'small contest-tied', 'Tied'), button);
			body.append(row);
		}
		item.append(photoImage(photo, 'contest-thumb', 96), body);
		return item;
	}));
	const published = state.results.find((result) => result.month === month);
	const open = isRatingOpen(month);
	const changed = published && !sameWinners(published.winners, order);
	let note;
	if (open) note = `Rating is open through ${lastRatingDay(month)}; you can publish after that.`;
	else if (!order.length) note = 'No ratings for this month.';
	else if (!published) note = `Rating closed. The top ${WINNERS_PER_MONTH} in this order become the winners. Use “Move up” to break ties.`;
	else if (changed) note = `Published ${publishedOn(published)}. You changed the order; publishing again replaces the winners.`;
	else note = `Published ${publishedOn(published)}. Use “Move up” on a tie to change the order.`;
	standingsNote.textContent = note;
	publishButton.textContent = published ? 'Publish again' : 'Publish winners';
	publishButton.hidden = open || order.length === 0 || (published && !changed);
}

function sameWinners(winners, order) {
	const top = order.slice(0, WINNERS_PER_MONTH);
	return winners.length === top.length && winners.every((winner, index) => winner.photoId === top[index].id);
}

function publishedOn(result) {
	const date = result.publishedAt?.toDate?.() ?? result.publishedAt;
	return date instanceof Date ? `on ${formatDate(date.toLocaleDateString('en-CA', { timeZone: 'America/Toronto' }))}` : 'already';
}

// After the deadline ratings can't change, so the published order only differs by tie-breaks; keep it.
function publishedOrder(month, ranked) {
	const published = state.results.find((result) => result.month === month);
	if (!published) return ranked;
	const rank = new Map(published.winners.map((winner) => [winner.photoId, winner.rank]));
	const position = (photo) => rank.get(photo.id) ?? Infinity;
	return ranked.map((photo, index) => ({ photo, index }))
		.sort((a, b) => position(a.photo) - position(b.photo) || a.index - b.index)
		.map(({ photo }) => photo);
}

async function loadStandings() {
	const month = standingsMonth.value;
	const id = state;
	setMessage(standingsMessage, '');
	standingsList.replaceChildren();
	try {
		const ratings = await getDocs(query(collection(db, 'ratings'), where('month', '==', month)));
		if (state !== id || standingsMonth.value !== month) return;
		const photos = state.photos.filter((photo) => photo.month === month);
		state.standing = publishedOrder(month, rankPhotos(photos, ratings.docs.map((snapshot) => snapshot.data())));
		renderStandings();
	} catch (error) {
		console.error('Could not load the standings', error);
		setMessage(standingsMessage, 'Couldn’t load the standings. Reload the page to try again.', 'error');
	}
}

standingsMonth.addEventListener('change', loadStandings);

publishButton.addEventListener('click', async () => {
	const month = standingsMonth.value;
	const winners = state.standing.slice(0, WINNERS_PER_MONTH).map((photo, index) => ({
		rank: index + 1, photoId: photo.id, uid: photo.uid, title: photo.title, name: photo.name,
		average: photo.average, count: photo.count,
	}));
	if (!window.confirm(`Publish ${winners.length} winner${winners.length > 1 ? 's' : ''} for ${monthLabel(month)}? Everyone signed in will see them.`)) return;
	publishButton.disabled = true;
	try {
		await setDoc(doc(db, 'results', month), { month, winners, publishedAt: serverTimestamp() });
		state.results = [{ month, winners, publishedAt: new Date() }, ...state.results.filter((result) => result.month !== month)]
			.sort((a, b) => b.month.localeCompare(a.month));
		renderResults(state.results);
		renderStandings();
		setMessage(standingsMessage, 'Winners published.', 'success');
	} catch (error) {
		console.error('Could not publish the winners', error);
		setMessage(standingsMessage, 'Publishing didn’t work. Please try again.', 'error');
	} finally {
		publishButton.disabled = false;
	}
});

// Approved photos with the reviewer's own ratings; photo admins also get the standings.
export async function loadGallery(user, approved, { isAdmin, isCurrent }) {
	const [mine, counts, results] = await Promise.all([
		getDocs(query(collection(db, 'ratings'), where('uid', '==', user.uid))),
		getDocs(query(collection(db, 'ratingCounts'), where('uid', '==', user.uid))),
		getDocs(collection(db, 'results')),
	]);
	if (!isCurrent()) return;
	state = {
		user,
		photos: newestFirst(approved),
		myRatings: new Map(mine.docs.map((snapshot) => [snapshot.data().photoId, snapshot.data()])),
		counters: new Map(counts.docs.map((snapshot) => [snapshot.data().month, snapshot.data()])),
		results: results.docs.map(toData).sort((a, b) => b.month.localeCompare(a.month)),
		standing: [],
	};
	renderGallery();
	renderResults(state.results);
	if (!isAdmin) return;
	const months = [...new Set(state.photos.map((photo) => photo.month))].sort().reverse();
	standingsMonth.replaceChildren(...months.map((month) => {
		const option = element('option', '', monthLabel(month));
		option.value = month;
		return option;
	}));
	standingsCard.hidden = months.length === 0;
	if (months.length) await loadStandings();
}
