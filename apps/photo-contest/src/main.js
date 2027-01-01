import {
	collection, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore/lite';
import { deleteObject, ref, uploadBytes } from 'firebase/storage';
import { setupAccount } from '../../shared/account.js';
import { decodeImage, whiteCanvas } from '../../shared/attachments.js';
import { requestBackend } from '../../shared/backend.js';
import { element, setMessage } from '../../shared/dom.js';
import { renderMembershipRequest } from '../../shared/membership-request.js';
import {
	DISPLAY_SIZE, MAX_ORIGINAL_BYTES, RETENTION, STATUS, contestMonth, fitWithin, newestFirst, uploadsLeft,
} from './contest.js';
import { db, storage } from './data.js';
import { isOwner, isPhotoAdmin, loadAdmins, resetAdmins } from './admins.js';
import { forgetDisplayUrls, originalUrl, photoFolder, photoImage } from './display.js';
import { loadGallery, resetGallery } from './gallery.js';
import '../../shared/styles.css';
import './contest.css';


const membershipStatus = document.querySelector('#membership-status');
const uploadButton = document.querySelector('#upload-button');
const notMember = document.querySelector('#not-member');
const uploadForm = document.querySelector('#upload-form');
const uploadsLeftText = document.querySelector('#uploads-left');
const fileInputs = [document.querySelector('#photo-camera'), document.querySelector('#photo-file')];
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
const reviewCard = document.querySelector('#review-card');
const reviewList = document.querySelector('#review-list');
const reviewEmpty = document.querySelector('#review-empty');
const message = document.querySelector('#message');

let currentUser = null;
let session = 0;
let objectUrls = [];
let selectedFile = null;

for (const [value, label] of Object.entries(RETENTION)) {
	const option = element('option', '', label);
	option.value = value;
	// defaultSelected keeps the longest choice as the default after the form resets.
	option.defaultSelected = value === 'archive';
	retentionSelect.append(option);
}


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
	reviewCard.hidden = true;
	resetGallery();
	resetAdmins();
	forgetDisplayUrls();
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
		renderMembershipRequest(notMember, {
			user,
			app: 'photo-contest',
			reason: 'it can’t upload photos yet. You can still browse and rate photos.',
			onMember: () => {
				if (id !== session) return;
				notMember.hidden = true;
				uploadButton.hidden = false;
			},
		});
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
	selectedFile = null;
	preview.hidden = true;
	preview.removeAttribute('src');
	uploadForm.hidden = true;
	uploadButton.hidden = false;
}

cancelButton.addEventListener('click', () => {
	closeForm();
	setMessage(uploadMessage, '');
});

// Either button picks the photo; the latest choice wins.
for (const input of fileInputs) {
	input.addEventListener('change', () => {
		const file = input.files?.[0];
		if (!file) return;
		selectedFile = file;
		for (const other of fileInputs) if (other !== input) other.value = '';
		const url = URL.createObjectURL(file);
		objectUrls.push(url);
		preview.src = url;
		preview.hidden = false;
	});
}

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
	const file = selectedFile;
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
	item.append(photoImage(photo, 'contest-thumb', 96), body);
	return item;
}

async function setStatus(photo, status, user, id, fields = {}) {
	try {
		await updateDoc(doc(db, 'photos', photo.id), { ...fields, ...(status ? { status } : {}), updatedAt: serverTimestamp() });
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
		const url = await originalUrl(photo);
		objectUrls.push(url);
		window.open(url, '_blank', 'noopener');
	} catch (error) {
		showError(message, error, 'Couldn’t open the original.');
	}
}

// A rejected photo comes back only when two different admins agree: one votes to restore, another approves.
function rejectedActions(photo, user, id, details) {
	const me = user.email.toLowerCase();
	const votes = photo.restoreVotes ?? [];
	details.push(element('p', 'muted small', photo.rejectedBy ? `Rejected by ${photo.rejectedBy}` : 'Rejected'));
	if (votes.length === 0) {
		return [actionButton('Vote to restore', 'button-secondary', () => setStatus(photo, null, user, id, { restoreVotes: [me] }))];
	}
	if (votes.includes(me)) {
		details.push(element('p', 'muted small', 'You voted to restore it; another admin needs to approve it.'));
		return [actionButton('Cancel my vote', 'button-ghost', () => setStatus(photo, null, user, id, { restoreVotes: [] }))];
	}
	details.push(element('p', 'muted small', `${votes.join(', ')} voted to restore it.`));
	return [actionButton('Approve', 'button-primary', () => setStatus(photo, 'approved', user, id, { restoreVotes: [...votes, me] }))];
}

function reviewItem(photo, user, id) {
	const details = [element('p', 'muted small', `${photo.name} · ${photo.month} · ${RETENTION[photo.retention] ?? ''}`)];
	const actions = [];
	if (photo.status === 'rejected') {
		actions.push(...rejectedActions(photo, user, id, details));
	} else {
		if (photo.status !== 'approved') actions.push(actionButton('Approve', 'button-primary', () => setStatus(photo, 'approved', user, id)));
		if (photo.status !== 'hidden') actions.push(actionButton('Hide', 'button-secondary', () => setStatus(photo, 'hidden', user, id)));
		actions.push(actionButton('Reject', 'button-ghost button-danger', async () => {
			if (window.confirm(`Reject “${photo.title}”? Bringing it back will need two admins to agree.`)) {
				await setStatus(photo, 'rejected', user, id, {
					rejectedBy: user.email.toLowerCase(), rejectedAt: serverTimestamp(), restoreVotes: [],
				});
			}
		}));
	}
	actions.push(actionButton('Original', 'button-ghost', () => openOriginal(photo)));
	return photoItem(photo, details, actions);
}

async function loadPhotos(user, id) {
	if (user.emailVerified === false) return;
	try {
		const mine = await getDocs(query(collection(db, 'photos'), where('uid', '==', user.uid)));
		if (id !== session) return;
		const photos = newestFirst(mine.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })))
			// Withdrawn photos and those the retention cleanup removed have no files left to show.
			.filter((photo) => !['withdrawn', 'removed'].includes(photo.status) && !photo.removedAt);
		myList.replaceChildren(...photos.map((photo) => myItem(photo, user, id)));
		myEmpty.hidden = photos.length > 0;
		myCard.hidden = false;

		const [approved, admin] = await Promise.all([
			getDocs(query(collection(db, 'photos'), where('status', '==', 'approved'))),
			isPhotoAdmin(user),
		]);
		if (id !== session) return;
		await loadGallery(user, approved.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })), {
			isAdmin: admin, isCurrent: () => id === session,
		});
		if (id !== session) return;

		if (!admin) return;
		if (isOwner(user)) await loadAdmins(() => id === session);
		if (id !== session) return;
		const queue = await getDocs(query(collection(db, 'photos'), where('status', 'in', ['pending', 'hidden', 'approved', 'rejected'])));
		if (id !== session) return;
		const order = { pending: 0, hidden: 1, approved: 2, rejected: 3 };
		const toReview = newestFirst(queue.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() })))
			.filter((photo) => !photo.removedAt)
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
