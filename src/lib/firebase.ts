import React from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);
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
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: Array<{
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
  detail?: string
): never {
  const errMessage = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo & { detail?: string } = {
    error: errMessage,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
    ...(detail ? { detail } : {}),
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  if (errMessage.toLowerCase().includes('permission-denied') || errMessage.includes('insufficient permissions')) {
    const safeOp = operationType.toUpperCase();
    const safeSection = path ? path.split('/')[0] : 'veritabani';
    const authState = !auth.currentUser
      ? 'Oturum açık değil'
      : auth.currentUser.emailVerified === false
        ? 'Google e-posta doğrulaması eksik'
        : 'Yetki kuralı reddetti';
    const extra = detail ? ` · ${detail}` : '';
    throw new Error(
      `Bu işlem için yetkiniz bulunmamaktadır veya oturum doğrulaması reddedildi. (${authState} · İşlem: ${safeOp} · Bölüm: ${safeSection}${extra})`
    );
  }
  throw new Error(errMessage || 'Veritabanı işlemi gerçekleştirilemedi.');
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

interface BoundaryState {
  hasError: boolean;
  message: string;
}

export class PortalErrorBoundary extends React.Component<
  { children: React.ReactNode },
  BoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { hasError: true, message: error?.message || 'Beklenmeyen bir hata oluştu.' };
  }

  override render() {
    if (this.state.hasError) {
      return React.createElement(
        'div',
        { className: 'min-h-screen bg-[#680571] text-white flex items-center justify-center p-6' },
        React.createElement(
          'div',
          {
            className:
              'max-w-md w-full border border-rose-400/50 bg-[#0E0C12] rounded-xl p-6 space-y-3 text-center',
          },
          React.createElement(
            'h2',
            { className: 'font-serif text-xl font-semibold text-white' },
            'Portal Oturum Hatası'
          ),
          React.createElement(
            'p',
            { className: 'text-xs text-rose-200 leading-relaxed' },
            this.state.message
          ),
          React.createElement(
            'button',
            {
              type: 'button',
              onClick: () => window.location.reload(),
              className:
                'px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer',
            },
            'Sayfayı Yenile'
          )
        )
      );
    }
    return this.props.children;
  }
}
