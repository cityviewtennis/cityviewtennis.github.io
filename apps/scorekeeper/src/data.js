import { getFirestore } from 'firebase/firestore';
import { app } from '../../shared/firebase.js';

// The full Firestore SDK (not lite): the board listens for live score changes.
export const db = getFirestore(app);
