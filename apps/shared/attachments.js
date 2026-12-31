import { element } from './dom.js';

const MAX_FILES = 3;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
// Photos are shrunk in the browser before upload, so larger originals are accepted.
const MAX_PHOTO_BYTES = 40 * 1024 * 1024;
const PHOTO_QUALITY = 0.85;
// Square previews shown at 72 CSS pixels; 160 pixels stays sharp on most phone screens.
const THUMB_SIZE = 160;
// The server accepts previews up to 14,000 characters.
const MAX_THUMB_CHARS = 13000;
const RESIZABLE_TYPES = /^image\/(jpeg|png|webp|heic|heif|avif|bmp)$/i;

function formatBytes(bytes) {
	return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function isPhoto(file) {
	return RESIZABLE_TYPES.test(file.type);
}

function readDataUrl(blob, name) {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.addEventListener('error', () => reject(new Error(`Could not read ${name}.`)));
		reader.addEventListener('load', () => {
			if (typeof reader.result === 'string') resolve(reader.result);
			else reject(new Error(`Could not read ${name}.`));
		});
		reader.readAsDataURL(blob);
	});
}

export async function decodeImage(file) {
	if (typeof createImageBitmap === 'function') {
		try {
			return await createImageBitmap(file, { imageOrientation: 'from-image' });
		} catch {
			// Fall back to an <img>, which some browsers decode more formats with.
		}
	}
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		return image;
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function whiteCanvas(width, height) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	// Transparent PNG areas would turn black in a JPEG.
	context.fillStyle = '#fff';
	context.fillRect(0, 0, width, height);
	context.imageSmoothingQuality = 'high';
	return { canvas, context };
}

function toJpeg(canvas) {
	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not prepare the photo.'))), 'image/jpeg', PHOTO_QUALITY);
	});
}

// A centre-cropped square, so previews line up neatly.
function thumbnail(source, width, height) {
	const side = Math.min(width, height);
	const { canvas, context } = whiteCanvas(THUMB_SIZE, THUMB_SIZE);
	context.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, THUMB_SIZE, THUMB_SIZE);
	for (const quality of [0.7, 0.5, 0.3]) {
		const url = canvas.toDataURL('image/jpeg', quality);
		if (url.length <= MAX_THUMB_CHARS) return url;
	}
	return '';
}

// Returns the photo to upload (at most maxSize pixels on its long side, as JPEG) and its preview,
// or null when the browser can't read the image, in which case the original is sent.
async function preparePhoto(file, maxSize) {
	let image;
	try {
		image = await decodeImage(file);
	} catch {
		return null;
	}
	try {
		const width = image.naturalWidth || image.width;
		const height = image.naturalHeight || image.height;
		if (!width || !height) return null;
		const scale = Math.min(1, maxSize / Math.max(width, height));
		const { canvas, context } = whiteCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
		context.drawImage(image, 0, 0, canvas.width, canvas.height);
		const thumb = thumbnail(canvas, canvas.width, canvas.height);
		const jpeg = await toJpeg(canvas);
		// A JPEG that was already small enough is sent as it is.
		if (scale === 1 && file.type === 'image/jpeg' && file.size <= jpeg.size) {
			return { name: file.name, type: file.type, blob: file, thumb };
		}
		const base = file.name.replace(/\.[^.]*$/, '') || 'photo';
		return { name: `${base}.jpg`, type: 'image/jpeg', blob: jpeg, thumb };
	} finally {
		image.close?.();
	}
}

async function readAttachment(file, maxPhotoSize) {
	const photo = isPhoto(file) ? await preparePhoto(file, maxPhotoSize) : null;
	const blob = photo?.blob ?? file;
	if (blob.size > MAX_FILE_BYTES) {
		throw new Error(`${file.name} is larger than 5 MB${photo ? ' even after resizing' : ''}.`);
	}
	const data = (await readDataUrl(blob, file.name)).split(',')[1] ?? '';
	const attachment = { name: photo?.name ?? file.name, type: photo?.type ?? file.type, data };
	if (photo?.thumb) attachment.thumb = photo.thumb;
	return attachment;
}

// "Take photo" and "Choose files" inputs feeding one removable list of up to 3 files.
// Photos are resized to maxPhotoSize pixels on their long side when read.
export function createAttachmentPicker({ fileInput, cameraInput, list, onProblem, maxPhotoSize = 1600 }) {
	let selected = [];

	function render() {
		list.replaceChildren(...selected.map((file, index) => {
			const item = document.createElement('li');
			const remove = element('button', 'button-link', 'Remove');
			remove.type = 'button';
			remove.setAttribute('aria-label', `Remove ${file.name}`);
			remove.addEventListener('click', () => {
				selected.splice(index, 1);
				render();
			});
			item.append(element('span', 'attachment-name', file.name), element('span', 'muted small', formatBytes(file.size)), remove);
			return item;
		}));
	}

	function add(input) {
		const problems = [];
		for (const file of input.files) {
			if (selected.length >= MAX_FILES) {
				problems.push(`You can attach up to ${MAX_FILES} files.`);
				break;
			}
			const limit = isPhoto(file) ? MAX_PHOTO_BYTES : MAX_FILE_BYTES;
			if (file.size > limit) {
				problems.push(`${file.name} is larger than ${formatBytes(limit)}.`);
				continue;
			}
			selected.push(file);
		}
		input.value = '';
		render();
		onProblem(problems.join(' '));
	}

	fileInput.addEventListener('change', () => add(fileInput));
	cameraInput.addEventListener('change', () => add(cameraInput));

	return {
		get count() { return selected.length; },
		reset() {
			selected = [];
			render();
		},
		// One at a time, so a phone never holds several full-size photos in memory.
		async read() {
			const attachments = [];
			for (const file of selected) attachments.push(await readAttachment(file, maxPhotoSize));
			return attachments;
		},
	};
}
