import {
	collection, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore/lite';
import { deleteObject, getBlob, ref, uploadBytes } from 'firebase/storage';
import { setupAccount } from '../../shared/account.js';
import { decodeImage, whiteCanvas } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { element, setMessage } from '../../shared/dom.js';
import {
	DISPLAY_SIZE, MAX_ORIGINAL_BYTES, RETENTION, STATUS, contestMonth, fitWithin, newestFirst, uploadsLeft,
} from './contest.js';
import { db, storage } from './data.js';
import '../../shared/styles.css';
import './contest.css';

const OWNER_EMAIL = 'cityviewtennis@gmail.com';

const membershipStatus = document.querySelector('#membership-status');
const uploadButton = document.querySelector('#upload-button');
const notMember = document.querySelector('#not-member');
const notMemberEmail = document.querySelector('#not-member-email');
const groupEmail = document.querySelector('#group-email');
const uploadForm = document.querySelector('#upload-form');
const uploadsLeftText = document.querySelector('#uploads-left');
const fileInput = document.querySelector('#photo-file');
const preview = document.querySelector('#photo-preview');
const titleInput = document.querySelector('#photo-title');
const retentionSelect = document.querySelector('#photo-retention');
const rightsInput = document.querySelector('#photo-rights');
const submitButton = document.querySelector('#photo-submit');
const cancelButton = document.querySelector('#photo-cancel');
const uploadMessage = document.querySelector('#upload-message');
const myCard = document.querySelector('#my-photos-card');
const myList = document.querySelector('#my-photos');
const myEmpty = document.querySelector('#my-photos-empty');
const galleryCard = document.querySelector('#gallery-card');
const gallery = document.querySelector('#gallery');
const galleryEmpty = document.querySelector('#gallery-empty');
const reviewCard = document.querySelector('#review-card');
const reviewList = document.querySelector('#review-list');
const reviewEmpty = document.querySelector('#review-empty');
const message = document.querySelector('#message');

let currentUser = null;
let session = 0;
let objectUrls = [];

for (const [value, label] of Object.entries(RETENTION)) {
	const option = element('option', '', label);
	option.value = value;
	retentionSelect.append(option);
}
retentionSelect.value = 'season';

const isOwner = (user) => user?.emailVerified === true && user.email?.toLowerCase() === OWNER_EMAIL;
const photoFolder = (photo) => `photos/${photo.uid}/${photo.id}`;

function showError(node, error, text) {
	console.error(text, error);
	setMessage(node, text, 'error');
}

function resetView() {
	session += 1;
	membershipStatus.hidden = false;
	membershipStatus.textContent = 'Checking whether you can upload…';
	uploadButton.hidden = true;
	notMember.hidden = true;
	uploadForm.hidden = true;
	myCard.hidden = true;
	galleryCard.hidden = true;
	reviewCard.hidden = true;
	setMessage(uploadMessage, '');
	setMessage(message, '');
	for (const url of objectUrls) URL.revokeObjectURL(url);
	objectUrls = [];
}

// Runs after sign-in without blocking the page; uploads trust this answer and don't check again.
async function checkMembership(user, id) {
	if (user.emailVerified === false) {
		membershipStatus.textContent = 'Verify your email (see above) to upload photos.';
		return;
	}
	try {
		const result = await requestBackend(user, 'checkPhotoMember');
		if (id !== session) return;
		membershipStatus.hidden = true;
		if (result.member === true) {
			uploadButton.hidden = false;
			return;
		}
		notMemberEmail.textContent = user.email || 'this account';
		groupEmail.textContent = result.groupEmail;
		notMember.hidden = false;
	} catch (error) {
		if (id !== session) return;
		console.error('checkPhotoMember failed', error);
		membershipStatus.textContent = 'Couldn’t check whether you can upload. Reload the page to try again.';
	}
}

async function monthlyCount(user) {
	const snapshot = await getDoc(doc(db, 'uploadCounts', `${user.uid}_${contestMonth(new Date())}`));
	return snapshot.exists() ? snapshot.data().count : 0;
}

uploadButton.addEventListener('click', async () => {
	uploadButton.hidden = true;
	uploadForm.hidden = false;
	setMessage(uploadMessage, '');
	uploadsLeftText.textContent = '';
	try {
		const left = uploadsLeft(await monthlyCount(currentUser));
		uploadsLeftText.textContent = `${left} of 30 uploads left this month.`;
		submitButton.disabled = left === 0;
	} catch (error) {
		console.error('Could not read the monthly upload count', error);
	}
});

function closeForm() {
	uploadForm.reset();
	retentionSelect.value = 'season';
	preview.hidden = true;
	preview.removeAttribute('src');
	uploadForm.hidden = true;
	uploadButton.hidden = false;
}

cancelButton.addEventListener('click', () => {
	closeForm();
	setMessage(uploadMessage, '');
});

fileInput.addEventListener('change', () => {
	const file = fileInput.files?.[0];
	preview.hidden = !file;
	if (!file) return;
	const url = URL.createObjectURL(file);
	objectUrls.push(url);
	preview.src = url;
});

// Drawing on a canvas drops EXIF data, including the location, from the shared copy.
async function displayCopy(file) {
	const image = await decodeImage(file);
	const size = fitWithin(image.width, image.height, DISPLAY_SIZE);
	const { canvas, context } = whiteCanvas(size.width, size.height);
	context.drawImage(image, 0, 0, size.width, size.height);
	image.close?.();
	const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
	if (!blob) throw new Error('Could not create the display copy.');
	return blob;
}

function validationProblem(file) {
	if (!file) return 'Choose a photo.';
	if (!file.type.startsWith('image/')) return 'Choose a photo file.';
	if (file.size > MAX_ORIGINAL_BYTES) return 'This photo is larger than 30 MB.';
	if (!titleInput.value.trim()) return 'Give your photo a title.';
	if (!rightsInput.checked) return 'Confirm the photo follows the contest rules.';
	return '';
}

uploadForm.addEventListener('submit', async (event) => {
	event.preventDefault();
	const user = currentUser;
	const file = fileInput.files?.[0];
	const problem = validationProblem(file);
	if (problem) {
		setMessage(uploadMessage, problem, 'error');
		return;
	}
	submitButton.disabled = true;
	setMessage(uploadMessage, 'Preparing your photo…');
	const photoRef = doc(collection(db, 'photos'));
	const folder = `photos/${user.uid}/${photoRef.id}`;
	let uploaded = [];
	try {
		let display;
		try {
			display = await displayCopy(file);
		} catch (error) {
			showError(uploadMessage, error, 'This browser can’t read that photo. Save it as a JPEG and try again.');
			return;
		}
		const month = contestMonth(new Date());
		const count = await monthlyCount(user);
		if (uploadsLeft(count) === 0) {
			setMessage(uploadMessage, 'You’ve used all 30 uploads this month.', 'error');
			return;
		}
		setMessage(uploadMessage, 'Uploading…');
		await uploadBytes(ref(storage, `${folder}/original`), file, { contentType: file.type });
		uploaded.push('original');
		await uploadBytes(ref(storage, `${folder}/display.jpg`), display, { contentType: 'image/jpeg' });
		uploaded.push('display.jpg');

		const batch = writeBatch(db);
		const counterRef = doc(db, 'uploadCounts', `${user.uid}_${month}`);
		batch.set(counterRef, count === 0 ? { uid: user.uid, month, count: 1 } : { count: count + 1 }, { merge: count > 0 });
		batch.set(photoRef, {
			uid: user.uid,
			name: (user.displayName || user.email.split('@')[0]).slice(0, 40),
			title: titleInput.value.trim().slice(0, 80),
			month,
			retention: retentionSelect.value,
			status: 'pending',
			createdAt: serverTimestamp(),
			updatedAt: serverTimestamp(),
		});
		await batch.commit();
		uploaded = [];
		closeForm();
		setMessage(uploadMessage, 'Thanks! Your photo is waiting for approval.', 'success');
		loadPhotos(user, session);
	} catch (error) {
		showError(uploadMessage, error, 'The upload didn’t finish. Please try again.');
	} finally {
		// Files without a record can't be seen by anyone else; remove them so a retry starts clean.
		await Promise.allSettled(uploaded.map((name) => deleteObject(ref(storage, `${folder}/${name}`))));
		submitButton.disabled = false;
	}
});

async function displayUrl(photo) {
	try {
		const url = URL.createObjectURL(await getBlob(ref(storage, `${photoFolder(photo)}/display.jpg`)));
		objectUrls.push(url);
		return url;
	} catch (error) {
		console.error(`Could not load the display copy of ${photo.id}`, error);
		return '';
	}
}

async function thumbnail(photo) {
	const image = element('img', 'contest-thumb');
	image.alt = photo.title;
	image.width = 96;
	image.height = 96;
	const url = await displayUrl(photo);
	if (url) image.src = url;
	return image;
}

function galleryItem(photo) {
	const item = element('li');
	const figure = element('figure');
	const link = element('a');
	link.target = '_blank';
	link.rel = 'noopener';
	const image = element('img');
	image.alt = photo.title;
	image.decoding = 'async';
	link.append(image);
	figure.append(link, element('figcaption', '', `${photo.title} · ${photo.name}`));
	item.append(figure);
	displayUrl(photo).then((url) => {
		if (!url) return;
		image.src = url;
		link.href = url;
	});
	return item;
}

function actionButton(text, className, onClick) {
	const button = element('button', `button ${className}`, text);
	button.type = 'button';
	button.addEventListener('click', async () => {
		button.disabled = true;
		try {
			await onClick();
		} finally {
			button.disabled = false;
		}
	});
	return button;
}

function photoItem(photo, details, actions) {
	const item = element('li', 'contest-item');
	const body = element('div', 'stack-sm');
	const status = element('p', 'small contest-status', STATUS[photo.status] ?? photo.status);
	status.dataset.status = photo.status;
	body.append(element('p', 'contest-title', photo.title), ...details, status);
	if (actions.length) {
		const row = element('div', 'contest-actions');
		row.append(...actions);
		body.append(row);
	}
	item.append(element('div'), body);
	thumbnail(photo).then((image) => item.firstChild.replaceWith(image));
	return item;
}

async function setStatus(photo, status, user, id) {
	try {
		await updateDoc(doc(db, 'photos', photo.id), { status, updatedAt: serverTimestamp() });
		if (status === 'withdrawn') {
			await Promise.allSettled(['original', 'display.jpg'].map((name) => deleteObject(ref(storage, `${photoFolder(photo)}/${name}`))));
		}
		await loadPhotos(user, id);
	} catch (error) {
		showError(message, error, 'That change didn’t save. Please try again.');
	}
}

function myItem(photo, user, id) {
	const actions = [];
	const open = ['pending', 'approved', 'hidden'].includes(photo.status);
	const details = [element('p', 'muted small', `Contest month ${photo.month}`)];
	if (open) {
		const select = element('select');
		select.setAttribute('aria-label', `Keep “${photo.title}”`);
		for (const [value, label] of Object.entries(RETENTION)) {
			const option = element('option', '', label);
			option.value = value;
			select.append(option);
		}
		select.value = photo.retention;
		select.addEventListener('change', async () => {
			select.disabled = true;
			try {
				await updateDoc(doc(db, 'photos', photo.id), { retention: select.value, updatedAt: serverTimestamp() });
				photo.retention = select.value;
			} catch (error) {
				select.value = photo.retention;
				showError(message, error, 'That change didn’t save. Please try again.');
			} finally {
				select.disabled = false;
			}
		});
		details.push(select);
		actions.push(actionButton('Withdraw', 'button-ghost button-danger', async () => {
			if (window.confirm(`Withdraw “${photo.title}”? It will be deleted and can’t be restored.`)) {
				await setStatus(photo, 'withdrawn', user, id);
			}
		}));
	} else {
		details.push(element('p', 'muted small', RETENTION[photo.retention] ?? ''));
	}
	return photoItem(photo, details, actions);
}

async function openOriginal(photo) {
	try {
		const url = URL.createObjectURL(await getBlob(ref(storage, `${photoFolder(photo)}/original`)));
		objectUrls.push(url);
		window.open(url, '_blank', 'noopener');
	} catch (error) {
		showError(message, error, 'Couldn’t open the original.');
	}
}

function reviewItem(photo, user, id) {
	const actions = [];
	if (photo.status !== 'approved') actions.push(actionButton('Approve', 'button-primary', () => setStatus(photo, 'approved', user, id)));
	if (photo.status !== 'hidden') actions.push(actionButton('Hide', 'button-secondary', () => setStatus(photo, 'hidden', user, id)));
	actions.push(actionButton('Reject', 'button-ghost button-danger', async () => {
		if (window.confirm(`Reject “${photo.title}”? The uploader will see it as not accepted.`)) {
			await setStatus(photo, 'rejected', user, id);
		}
	}));
	actions.push(actionButton('Original', 'button-ghost', () => openOriginal(photo)));
	const details = [element('p', 'muted small', `${photo.name} · ${photo.month} · ${RETENTION[photo.retention] ?? ''}`)];
	return photoItem(photo, details, actions);
}

async function loadPhotos(user, id) {
	if (user.emailVerified === false) return;
	try {
		const mine = await getDocs(query(collection(db, 'photos'), where('uid', '==', user.uid)));
		if (id !== session) return;
		const photos = newestFirst(mine.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })))
			.filter((photo) => photo.status !== 'withdrawn');
		myList.replaceChildren(...photos.map((photo) => myItem(photo, user, id)));
		myEmpty.hidden = photos.length > 0;
		myCard.hidden = false;

		const approved = await getDocs(query(collection(db, 'photos'), where('status', '==', 'approved')));
		if (id !== session) return;
		const shown = newestFirst(approved.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })));
		gallery.replaceChildren(...shown.map(galleryItem));
		galleryEmpty.hidden = shown.length > 0;
		galleryCard.hidden = false;

		if (!isOwner(user)) return;
		const queue = await getDocs(query(collection(db, 'photos'), where('status', 'in', ['pending', 'hidden', 'approved'])));
		if (id !== session) return;
		const order = { pending: 0, hidden: 1, approved: 2 };
		const toReview = newestFirst(queue.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })))
			.sort((a, b) => order[a.status] - order[b.status]);
		reviewList.replaceChildren(...toReview.map((photo) => reviewItem(photo, user, id)));
		reviewEmpty.hidden = toReview.length > 0;
		reviewCard.hidden = false;
	} catch (error) {
		if (id === session) showError(message, error, 'Couldn’t load photos. Reload the page to try again.');
	}
}

setupAccount({
	onUserChanged: (user) => {
		resetView();
		currentUser = user;
		if (!user) return;
		const id = session;
		checkMembership(user, id);
		loadPhotos(user, id);
	},
});
