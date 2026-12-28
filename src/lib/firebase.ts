import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function extractFriendlyError(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const raw = error.message;
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed.error) {
      if (parsed.error.toLowerCase().includes('quota exceeded')) {
        return 'Daily database quota reached. Please try again tomorrow.';
      }
      if (parsed.error.toLowerCase().includes('permission')) {
        if (parsed.authInfo?.emailVerified === false) {
          return 'Permission denied. Please sign in with a verified account.';
        }
        const target = parsed.path ? ` on ${parsed.path}` : '';
        const op = parsed.operationType ? ` (${parsed.operationType})` : '';
        return `Permission denied${target}${op}.`;
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Email/password sign-in is not enabled yet. Use Google Sign-In, or enable Email/Password under Firebase Console → Authentication → Sign-in method.';
  }
  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password')) {
    return 'Invalid email or password.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Password should be at least 6 characters.';
  }
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Sign-in window was closed before completing.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
  }
  if (raw.toLowerCase().includes('quota exceeded')) {
    return 'Daily database quota reached. Please try again tomorrow.';
  }
  return raw || fallback;
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
