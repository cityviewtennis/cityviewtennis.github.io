import { getBlob, ref } from 'firebase/storage';
import { storage } from './data.js';

const urls = new Map();

export const photoFolder = (photo) => `photos/${photo.uid}/${photo.id}`;

// Downloads go through the Storage rules, so each copy is fetched as a blob once per sign-in.
export function displayUrl(photo) {
	const path = `${photoFolder(photo)}/display.jpg`;
	if (!urls.has(path)) {
		urls.set(path, getBlob(ref(storage, path)).then((blob) => URL.createObjectURL(blob)).catch((error) => {
			console.error(`Could not load the display copy of ${photo.id}`, error);
			urls.delete(path);
			return '';
		}));
	}
	return urls.get(path);
}

export async function originalUrl(photo) {
	return URL.createObjectURL(await getBlob(ref(storage, `${photoFolder(photo)}/original`)));
}

export function forgetDisplayUrls() {
	for (const pending of urls.values()) pending.then((url) => url && URL.revokeObjectURL(url));
	urls.clear();
}

export function photoImage(photo, className, size) {
	const image = document.createElement('img');
	image.className = className;
	image.alt = photo.title;
	image.decoding = 'async';
	if (size) {
		image.width = size;
		image.height = size;
	}
	displayUrl(photo).then((url) => { if (url) image.src = url; });
	return image;
}
