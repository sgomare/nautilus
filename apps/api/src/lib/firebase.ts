import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage, type Storage } from 'firebase-admin/storage';
import { env } from '../config/env';

// ==============================================================================
// Firebase Admin SDK singletons. Initialized lazily so tests (and tooling) can
// import modules without credentials. In production the app must be configured
// with a service account - Firebase is the backbone of the platform.
// ==============================================================================

let app: App | null = null;

export function initFirebase(): App {
  if (app && getApps().length > 0) return app;
  if (getApps().length > 0) {
    app = getApps()[0] as App;
    return app;
  }

  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    app = initializeApp({
      credential: cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL,
        privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      }),
      projectId: env.FIREBASE_PROJECT_ID,
      storageBucket: env.FIREBASE_STORAGE_BUCKET,
    });
    return app;
  }

  if (env.GOOGLE_APPLICATION_CREDENTIALS || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    app = initializeApp({
      projectId: env.FIREBASE_PROJECT_ID,
      storageBucket: env.FIREBASE_STORAGE_BUCKET,
    });
    return app;
  }

  throw new Error(
    'Firebase is not configured. Set FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY ' +
      '(or GOOGLE_APPLICATION_CREDENTIALS). See .env.example.'
  );
}

export function db(): Firestore {
  initFirebase();
  return getFirestore();
}

export function authAdmin(): Auth {
  initFirebase();
  return getAuth();
}

export function storageAdmin(): Storage {
  initFirebase();
  return getStorage();
}

export function storageBucketName(): string {
  if (env.FIREBASE_STORAGE_BUCKET) return env.FIREBASE_STORAGE_BUCKET;
  initFirebase();
  return `${env.FIREBASE_PROJECT_ID}.appspot.com`;
}