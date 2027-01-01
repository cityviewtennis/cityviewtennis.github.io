import { requestBackend } from './backend.js';
import { element, errorMessage, setMessage } from './dom.js';

function field(id, label, hint, attributes) {
	const wrap = element('div', 'field');
	const labelNode = element('label', '', label);
	labelNode.htmlFor = id;
	const input = element('input');
	Object.assign(input, { id, name: id, type: 'text', ...attributes });
	input.setAttribute('aria-describedby', `${id}-hint`);
	const hintNode = element('p', 'hint', hint);
	hintNode.id = `${id}-hint`;
	wrap.append(labelNode, input, hintNode);
	return wrap;
}

// Shown when the signed-in email isn't in the members group: explains why, and lets the user ask
// the club (in a collapsed form) to add them. `app` is 'photo-contest' or 'scorekeeper'.
export function renderMembershipRequest(container, { user, app, reason, onMember }) {
	const email = user.email || 'this account';
	const intro = element('p');
	intro.append(element('strong', '', email), ` isn’t on the City View Members mailing list, so ${reason}`);

	const details = element('details', 'member-request');
	details.append(element('summary', '', 'Ask the club to add this email'));
	const form = element('form', 'stack');
	form.noValidate = true;
	const lead = element('p', 'muted small', 'Everything below is optional; it helps the club find your membership. The club replies to this email.');
	const submit = element('button', 'button button-primary', 'Send request');
	submit.type = 'submit';
	const status = element('p', 'message');
	status.setAttribute('role', 'status');
	form.append(
		lead,
		field(`${app}-order`, 'Order number', 'From your membership registration.', { size: 6, maxLength: 9, autocomplete: 'off', pattern: '[A-Za-z0-9#\\-]*' }),
		field(`${app}-primary`, 'Primary account name or email', 'For a family membership, the main member.', { maxLength: 120, autocomplete: 'off' }),
		field(`${app}-alias`, 'Also known as', 'Another name the club may know you by.', { maxLength: 80, autocomplete: 'off' }),
		submit,
		status,
	);
	details.append(form);

	const other = element('p', 'muted small', 'Or sign out and sign in with the email that’s already on the list, such as the main member’s email for a family membership.');
	container.replaceChildren(intro, details, other);

	form.addEventListener('submit', async (event) => {
		event.preventDefault();
		const [orderNumber, primaryAccount, alias] = [...form.querySelectorAll('input')].map((input) => input.value.trim());
		if (!/^[A-Za-z0-9#-]*$/.test(orderNumber)) {
			setMessage(status, 'Order number can have only letters, digits, # and -.', 'error');
			return;
		}
		submit.disabled = true;
		setMessage(status, 'Sending…');
		try {
			const result = await requestBackend(user, 'requestClubMembership', { app, orderNumber, primaryAccount, alias });
			if (result.member) {
				onMember?.();
				return;
			}
			const done = element('p', 'message', `Request sent. The club will reply to ${email}. Once you’re added, reload this page; it can take up to 10 minutes.`);
			done.dataset.tone = 'success';
			done.setAttribute('role', 'status');
			details.replaceWith(done);
		} catch (error) {
			console.error('requestClubMembership failed', error);
			setMessage(status, errorMessage(error, 'Couldn’t send the request. Try again later.'), 'error');
			submit.disabled = false;
		}
	});
}
