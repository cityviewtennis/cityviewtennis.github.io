import { AgentPlatformBackend, getAI, getGenerativeModel } from 'firebase/ai';
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check';
import { app } from '../../shared/firebase.js';
import pages from './club-pages.json';
import { HISTORY_TURNS, systemInstruction } from './prompt.js';

export { pages };

// Fast and low-cost; answers are short and come from about 13,000 characters of club text.
const MODEL = 'gemini-3.8-flash';
// The Agent Platform Gemini API (formerly Vertex AI) bills the Blaze plan's Cloud billing
// account, with no prepaid credits. "global" lets Google answer from any region; Montréal
// (northamerica-northeast1) refused many requests for this model.
const LOCATION = 'global';
let model;

// App Check proves requests come from this site (reCAPTCHA Enterprise, invisible).
// Firebase AI Logic rejects requests without it once enforcement is on in the console.
function getModel() {
	if (model) return model;
	const siteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY;
	// On localhost, reCAPTCHA may not run (for example in an editor's built-in browser), so the
	// dev server uses a debug token registered under App Check > Apps > Manage debug tokens.
	if (import.meta.env.DEV) self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
	if (siteKey) {
		initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
	} else {
		console.warn('VITE_RECAPTCHA_SITE_KEY is not set; Ask the club runs without App Check.');
	}
	const ai = getAI(app, { backend: new AgentPlatformBackend(LOCATION) });
	model = getGenerativeModel(ai, {
		model: MODEL,
		systemInstruction: systemInstruction(pages),
		// Thinking tokens count toward maxOutputTokens; LOW thinking is enough to look up rules,
		// and the cap leaves room for a short answer after it.
		generationConfig: { temperature: 0.2, maxOutputTokens: 2000, thinkingConfig: { thinkingLevel: 'LOW' } },
	});
	return model;
}

// A conversation: ask(question, onText) streams the answer, calling onText with the text so far.
export function createConversation() {
	const history = [];
	const send = async (question, onText) => {
		const chat = getModel().startChat({ history: history.slice(-HISTORY_TURNS * 2) });
		const result = await chat.sendMessageStream(question);
		let text = '';
		for await (const chunk of result.stream) {
			text += chunk.text();
			onText(text);
		}
		return text;
	};
	return {
		async ask(question, onText) {
			let text;
			try {
				text = await send(question, onText);
			} catch (error) {
				// Gemini sometimes briefly refuses (billing eligibility checks, overloaded servers)
				// before sending any text; one retry after a short pause usually works.
				if (!isRetryable(error)) throw error;
				await new Promise((resolve) => { setTimeout(resolve, 1500); });
				text = await send(question, onText);
			}
			history.push({ role: 'user', parts: [{ text: question }] }, { role: 'model', parts: [{ text }] });
			return text;
		},
	};
}

function isRetryable(error) {
	return /eligible paid billing|\b(500|502|503|504)\b|overloaded|unavailable/i.test(String(error?.message ?? ''));
}

export function friendlyError(error) {
	const message = String(error?.message ?? '');
	if (/prepay|credits|billing/i.test(message)) return 'Sorry, the assistant isn’t available right now. Email info@cityviewtennis.ca and we’ll help.';
	if (/app ?check|recaptcha|\b40[13]\b/i.test(message)) return 'We couldn’t confirm this browser. Reload the page and try again.';
	if (/\b429\b|quota|resource.exhausted|rate.limit/i.test(message)) return 'Lots of questions right now. Please try again in a minute.';
	if (/network|failed to fetch|offline/i.test(message)) return 'You seem to be offline. Check your connection and try again.';
	return 'Sorry, the assistant isn’t available right now. Email info@cityviewtennis.ca and we’ll help.';
}

// Records the question for the weekly summary email, without waiting for a reply, so it never
// slows the answer. Only the published site logs, so local testing doesn't fill the sheet.
export function logQuestion({ question, answered, sources }) {
	const url = import.meta.env.VITE_APPS_SCRIPT_URL;
	if (!import.meta.env.PROD || !url) return;
	try {
		fetch(url, {
			method: 'POST',
			mode: 'no-cors',
			keepalive: true,
			headers: { 'Content-Type': 'text/plain' },
			body: JSON.stringify({ action: 'logQuestion', question, answered, sources }),
		}).catch(() => {});
	} catch {
		// Logging is optional.
	}
}
