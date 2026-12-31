import { getFirestore } from 'firebase/firestore/lite';
import { getStorage } from 'firebase/storage';
import { app } from '../../shared/firebase.js';

export const db = getFirestore(app);
export const storage = getStorage(app, `gs://${import.meta.env.VITE_FIREBASE_PROJECT_ID}.firebasestorage.app`);
