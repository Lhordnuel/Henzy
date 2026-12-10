import { getApp, getApps, initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from "firebase/auth";
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

export const firebaseApp =
  getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);

function createFirestoreDb() {
  try {
    return initializeFirestore(
      firebaseApp,
      { experimentalForceLongPolling: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreDb();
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

export function isTransientFirestoreOfflineError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? error.message.toLowerCase()
      : String(error).toLowerCase();
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code || "").toLowerCase()
      : "";
  return (
    code === "unavailable" ||
    msg.includes("the client is offline") ||
    msg.includes("failed to get document because the client is offline") ||
    msg.includes("unavailable")
  );
}

export async function withFirestoreRetry<T>(
  operation: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (!isTransientFirestoreOfflineError(err) || attempt === maxRetries) {
        throw err;
      }
      await enableNetwork(db).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return false;
  }
  try {
    await withFirestoreRetry(
      () => getDocFromServer(doc(db, "test", "connection")),
      2
    );
    return true;
  } catch (error) {
    if (isTransientFirestoreOfflineError(error)) {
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
    rawMessage.includes("popup-closed-by-user") ||
    code === "auth/cancelled-popup-request"
  ) {
    return {
      code: code || "auth/popup-closed-by-user",
      message: "Sign-in window closed before completing authentication.",
      isUnauthorizedDomain: false,
      currentHostname,
      consoleUrl,
    };
  }

  if (
    code === "auth/network-request-failed" ||
    rawMessage.includes("network-request-failed")
  ) {
    return {
      code: "auth/network-request-failed",
      message:
        "Network error reaching Google Sign-In. Check your connection and retry, or continue in Local Paper Mode.",
      isUnauthorizedDomain: false,
      currentHostname,
      consoleUrl,
    };
  }

  // Never leak raw serialized FirestoreErrorInfo JSON into the UI
  if (rawMessage.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: string;
        operationType?: string;
      };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        const inner = parsed.error.trim();
        const friendly = /permission|insufficient/i.test(inner)
          ? "Cloud sync could not verify your Firestore permissions. Please sign out and sign back in with Google, or continue in Local Paper Mode."
          : /offline|unavailable/i.test(inner)
            ? "Could not reach Cloud Sync right now. Check your connection and retry, or continue in Local Paper Mode."
            : `Cloud sync failed: ${inner}`;
        return {
          code: code || "firestore/sync-error",
          message: friendly,
          isUnauthorizedDomain: false,
          currentHostname,
          consoleUrl,
        };
      }
    } catch {
      // fall through
    }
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
  try {
    const credential = await signInWithPopup(auth, googleProvider);
    return credential.user;
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code || "")
        : "";
    const isTopLevelWindow =
      typeof window !== "undefined" && window.self === window.top;
    if (code === "auth/popup-blocked" && isTopLevelWindow) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function checkGoogleRedirectResult() {
  try {
    const result = await getRedirectResult(auth);
    return result?.user ?? null;
  } catch {
    return null;
  }
}

export async function signOutFirebase() {
  await signOut(auth);
}
