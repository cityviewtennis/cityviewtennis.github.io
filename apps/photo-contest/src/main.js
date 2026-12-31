import { setupAccount } from '../../shared/account.js';
import { requestBackend } from '../../shared/backend.js';
import { setMessage } from '../../shared/dom.js';
import '../../shared/styles.css';

const membershipStatus = document.querySelector('#membership-status');
const uploadButton = document.querySelector('#upload-button');
const notMember = document.querySelector('#not-member');
const notMemberEmail = document.querySelector('#not-member-email');
const groupEmail = document.querySelector('#group-email');
const message = document.querySelector('#message');

let checkId = 0;

function showChecking() {
	membershipStatus.hidden = false;
	membershipStatus.textContent = 'Checking whether you can upload…';
	uploadButton.hidden = true;
	notMember.hidden = true;
}

// Runs after sign-in without blocking the page; the upload flow trusts this answer and doesn't check again.
async function checkMembership(user) {
	const id = ++checkId;
	showChecking();
	// The backend ignores unverified emails; the profile card above explains how to verify.
	if (user.emailVerified === false) {
		membershipStatus.textContent = 'Verify your email (see above) to upload photos.';
		return;
	}
	try {
		const result = await requestBackend(user, 'checkPhotoMember');
		if (id !== checkId) return;
		membershipStatus.hidden = true;
		if (result.member === true) {
			uploadButton.hidden = false;
			return;
		}
		notMemberEmail.textContent = user.email || 'this account';
		groupEmail.textContent = result.groupEmail;
		notMember.hidden = false;
	} catch (error) {
		if (id !== checkId) return;
		console.error('checkPhotoMember failed', error);
		membershipStatus.textContent = 'Couldn’t check whether you can upload. Reload the page to try again.';
	}
}

uploadButton.addEventListener('click', () => {
	setMessage(message, 'Uploads open when the contest pilot starts.');
});

setupAccount({
	onUserChanged: (user) => {
		setMessage(message, '');
		if (user) {
			checkMembership(user);
		} else {
			checkId += 1;
			showChecking();
		}
	},
});
