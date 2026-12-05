import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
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
  path: string | null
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
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return true;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("the client is offline") ||
        error.message.includes("unavailable"))
    ) {
      console.error(
        "Firestore connection check failed. Verify Firebase configuration."
      );
      return false;
    }
    // Permission denied on /test/connection is expected when rules deny unknown docs,
    // which still confirms Firestore backend reachability.
    return true;
  }
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export function getFirebaseAuthErrorDetails(err: unknown): {
  code: string;
  message: string;
  isUnauthorizedDomain: boolean;
  currentHostname: string;
  consoleUrl: string;
} {
  const currentHostname =
    typeof window !== "undefined" ? window.location.hostname : "";
  const consoleUrl = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code || "")
      : "";

  const isUnauthorizedDomain =
    code === "auth/unauthorized-domain" ||
    rawMessage.includes("auth/unauthorized-domain");

  if (isUnauthorizedDomain) {
    return {
      code: "auth/unauthorized-domain",
      message: `Firebase Auth does not yet recognize "${currentHostname}". Add it under Firebase Auth → Settings → Authorized domains, or continue in Local Paper Mode below.`,
      isUnauthorizedDomain: true,
      currentHostname,
      consoleUrl,
    };
  }

  if (code === "auth/popup-blocked" || rawMessage.includes("popup-blocked")) {
    return {
      code: "auth/popup-blocked",
      message:
        "Browser blocked the Google sign-in popup. Allow popups for this site or continue in Local Paper Mode below.",
      isUnauthorizedDomain: false,
      currentHostname,
      consoleUrl,
    };
  }

  if (
    code === "auth/popup-closed-by-user" ||
    rawMessage.includes("popup-closed-by-user")
  ) {
    return {
      code: "auth/popup-closed-by-user",
      message: "Sign-in window closed before completing authentication.",
      isUnauthorizedDomain: false,
      currentHostname,
      consoleUrl,
    };
  }

  return {
    code: code || "auth/unknown",
    message: rawMessage || "Sign in failed. Please retry.",
    isUnauthorizedDomain: false,
    currentHostname,
    consoleUrl,
  };
}

export async function signInWithGooglePopup() {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function signOutFirebase() {
  await signOut(auth);
}
