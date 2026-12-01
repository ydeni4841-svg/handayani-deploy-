import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  doc,
  collection,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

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
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function fetchPublicNewsFromFirestore() {
  try {
    const snap = await getDocs(collection(db, 'news'));
    return snap.docs.map((d) => d.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'news');
  }
}

export async function submitPublicLeadToFirestore(payload: {
  id: string;
  name: string;
  phone: string;
  email?: string;
  message?: string;
  source: string;
  createdAt: string;
}) {
  try {
    const cleanPayload: Record<string, string> = {
      id: payload.id,
      name: payload.name.slice(0, 120),
      phone: payload.phone.slice(0, 32),
      source: payload.source.slice(0, 64),
      status: 'LEAD_BARU',
      createdAt: payload.createdAt,
    };
    if (payload.email) cleanPayload.email = payload.email.slice(0, 180);
    if (payload.message) cleanPayload.message = payload.message.slice(0, 1000);
    await setDoc(doc(db, 'leads', payload.id), cleanPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `leads/${payload.id}`);
  }
}
