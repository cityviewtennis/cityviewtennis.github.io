import {
	onAuthStateChanged,
	sendEmailVerification,
	signInWithEmailAndPassword,
	signOut,
	updateProfile,
} from 'firebase/auth';
import { element } from './dom.js';
import { auth } from './firebase.js';
import { MICROSOFT_LOGO, authErrorMessage, linkPendingMicrosoft, signInWith } from './sign-in.js';

// Wires the sign-in card and profile card that every app page shares,
// then calls onUserChanged(user or null) whenever the signed-in user changes.
export function setupAccount({ onUserChanged }) {
	const signedOutView = document.querySelector('#signed-out-view');
	const signInForm = document.querySelector('#sign-in-form');
	const googleSignInButton = document.querySelector('#google-sign-in-button');
	const emailInput = document.querySelector('#email');
	const passwordInput = document.querySelector('#password');
	const signedInView = document.querySelector('#signed-in-view');
	const signedInDisplayName = document.querySelector('#signed-in-display-name');
	const displayNameForm = document.querySelector('#display-name-form');
	const displayNameInput = document.querySelector('#display-name');
	const signOutButton = document.querySelector('#sign-out-button');
	const message = document.querySelector('#message');
	const signInButton = signInForm.querySelector('button[type="submit"]');
	const microsoftSignInButton = element('button', 'button button-microsoft button-block', '');
	microsoftSignInButton.type = 'button';
	microsoftSignInButton.innerHTML = `${MICROSOFT_LOGO}<span>Continue with Microsoft</span>`;
	googleSignInButton.after(microsoftSignInButton);

	// The backend only trusts verified emails, so unverified accounts can't be matched to their
	// tasks, issues or admin rights until they verify.
	const signedInEmail = element('p', 'muted small');
	signedInDisplayName.after(signedInEmail);
	const verifyNote = element('div', 'verify-note');
	const verifyText = element('p', '', '');
	const sendVerifyButton = element('button', 'button button-secondary', 'Send verification email');
	sendVerifyButton.type = 'button';
	const checkVerifyButton = element('button', 'button-link', 'I\u2019ve verified');
	checkVerifyButton.type = 'button';
	const verifyButtons = element('div', 'verify-buttons');
	verifyButtons.append(sendVerifyButton, checkVerifyButton);
	verifyNote.append(verifyText, verifyButtons);
	verifyNote.hidden = true;
	signedInDisplayName.closest('.profile-card').append(verifyNote);

	function showVerifyNote(user) {
		signedInEmail.textContent = user?.email ?? '';
		verifyNote.hidden = !user?.email || user.emailVerified;
		verifyText.textContent = `Your email ${user?.email ?? ''} isn\u2019t verified yet, so the club can\u2019t match `
			+ 'you to your tasks, issues or emails. Send yourself a verification email, click the link in it, '
			+ 'then press \u201cI\u2019ve verified\u201d. Signing in with Google avoids this step.';
	}

	sendVerifyButton.addEventListener('click', async () => {
		const user = auth.currentUser;
		if (!user) return;
		message.textContent = '';
		sendVerifyButton.disabled = true;
		try {
			await sendEmailVerification(user, { url: window.location.href });
			message.textContent = `Verification email sent to ${user.email}. Check your inbox and spam folder.`;
		} catch (error) {
			showError(error);
		} finally {
			sendVerifyButton.disabled = false;
		}
	});

	checkVerifyButton.addEventListener('click', async () => {
		const user = auth.currentUser;
		if (!user) return;
		message.textContent = '';
		checkVerifyButton.disabled = true;
		try {
			await user.reload();
			if (!auth.currentUser?.emailVerified) {
				message.textContent = 'Not verified yet. Open the link in the verification email first.';
				return;
			}
			// A fresh token carries the verified flag to the backend.
			await auth.currentUser.getIdToken(true);
			showVerifyNote(auth.currentUser);
			message.textContent = 'Email verified.';
			onUserChanged(auth.currentUser);
		} catch (error) {
			showError(error);
		} finally {
			checkVerifyButton.disabled = false;
		}
	});

	function showError(error) {
		message.textContent = authErrorMessage(error);
	}

	function setSignInBusy(isBusy) {
		signInButton.disabled = isBusy;
		googleSignInButton.disabled = isBusy;
		microsoftSignInButton.disabled = isBusy;
	}

	async function providerSignIn(name) {
		message.textContent = '';
		setSignInBusy(true);
		try {
			const note = await signInWith(name);
			if (note) message.textContent = note;
		} catch (error) {
			if (error?.email) emailInput.value = error.email;
			showError(error);
		} finally {
			setSignInBusy(false);
		}
	}

	signInForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		message.textContent = '';
		setSignInBusy(true);
		try {
			const { user } = await signInWithEmailAndPassword(auth, emailInput.value.trim(), passwordInput.value);
			passwordInput.value = '';
			const note = await linkPendingMicrosoft(user);
			if (note) message.textContent = note;
		} catch (error) {
			showError(error);
		} finally {
			setSignInBusy(false);
		}
	});

	googleSignInButton.addEventListener('click', () => providerSignIn('google'));
	microsoftSignInButton.addEventListener('click', () => providerSignIn('microsoft'));

	displayNameForm.addEventListener('submit', async (event) => {
		event.preventDefault();
		message.textContent = '';
		const user = auth.currentUser;
		const displayName = displayNameInput.value.trim();
		if (!user || !displayName) {
			message.textContent = 'Sign in and enter a display name before saving.';
			return;
		}
		const saveButton = displayNameForm.querySelector('button[type="submit"]');
		saveButton.disabled = true;
		try {
			await updateProfile(user, { displayName });
			signedInDisplayName.textContent = displayName;
			message.textContent = 'Display name saved.';
		} catch (error) {
			showError(error);
		} finally {
			saveButton.disabled = false;
		}
	});

	signOutButton.addEventListener('click', async () => {
		message.textContent = '';
		try {
			await signOut(auth);
		} catch (error) {
			showError(error);
		}
	});

	onAuthStateChanged(
		auth,
		(user) => {
			signedOutView.hidden = Boolean(user);
			signedInView.hidden = !user;
			const displayName = user?.displayName ?? '';
			displayNameInput.value = displayName;
			signedInDisplayName.textContent = displayName || 'Choose a display name';
			showVerifyNote(user);
			if (!user && window.location.hash === '#email') emailInput.focus();
			onUserChanged(user);
		},
		showError,
	);
}
