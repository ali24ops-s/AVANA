/**
 * Authentication provider.
 *
 * Centralises auth state for the application:
 *  - Fetches /v1/me on mount to determine auth state
 *  - Exposes user, memberships, loading, error, signIn, signUp, verifyChannel, sendVerification, signOut
 *  - Handles loading, success, error, and unauthorized states
 */

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { createApiClient, getApiBaseUrl } from "../lib/api/client.js";
import { createAuthApi } from "../lib/api/auth.js";
import { ApiError } from "../lib/api/errors.js";
import { useQueryClient } from "@tanstack/react-query";
import { resetPocketEtagRegistry } from "../hooks/pocketEtagRegistry.js";
import type {
  MeResponse,
  PhoneVerifyOtpResponse,
  SignInResponse,
  UserMembership,
  UserResource,
  VerificationChannel,
} from "@avana/contracts";

export type AuthState = {
  /** Current authenticated user, or null if not authenticated. */
  user: UserResource | null;
  /** Organization memberships (with roles) for the authenticated user. */
  memberships: UserMembership[];
  /** True while initial auth check is in progress. */
  isLoading: boolean;
  /** Error that occurred during sign-in or initial auth check. */
  error: string | null;
  /** True if the user is authenticated. */
  isAuthenticated: boolean;
  /** True if the authenticated user's email is verified. */
  isEmailVerified: boolean;
  /** True if the authenticated user's phone is verified. */
  isPhoneVerified: boolean;
  /** True if the authenticated user has at least one verified channel. */
  isVerified: boolean;
  /** Sign in with email and password. */
  signIn: (email: string, password: string) => Promise<SignInResponse | void>;
  /** Auto-login for isolated Local Worker 2. */
  workerAutoLogin: () => Promise<MeResponse | void>;
  /** Request login OTP for phone number. */
  sendPhoneLoginOtp: (phoneNumber: string) => Promise<void>;
  /** Verify login OTP and create session. */
  verifyPhoneLoginOtp: (phoneNumber: string, code: string) => Promise<PhoneVerifyOtpResponse | void>;
  /** Register a new user account with email, password, name, phone, firstName, lastName, major, university, faculty, department. */
  signUp: (
    email: string,
    password: string,
    name?: string,
    phoneNumber?: string,
    firstName?: string,
    lastName?: string,
    referralCode?: string,
    major?: string,
    university?: string,
    faculty?: string,
    department?: string,
    role?: string,
    autoSendVerification?: boolean,
  ) => Promise<void>;
  /** Send a verification code to chosen channel (email or phone). */
  sendVerification: (channel: VerificationChannel) => Promise<void>;
  /** Verify code for chosen channel (email or phone). */
  verifyChannel: (channel: VerificationChannel, code: string) => Promise<void>;
  /** Verify 6-digit email verification code (legacy). */
  verifyEmail: (code: string) => Promise<void>;
  /** Request resending a verification code (legacy). */
  resendVerification: (email?: string) => Promise<void>;
  /** Request password reset email. */
  forgotPassword: (email: string) => Promise<{ message: string; cooldown_seconds?: number }>;
  /** Reset password using token. */
  resetPassword: (token: string, password: string) => Promise<{ message: string }>;
  /** Update profile name, academic major, teacher affiliations, phone or email. */
  updateProfile: (
    firstName?: string,
    lastName?: string,
    name?: string,
    major?: string | null,
    university?: string | null,
    faculty?: string | null,
    department?: string | null,
    phoneNumber?: string | null,
    email?: string,
  ) => Promise<void>;
  /** Sign out (revoke session). */
  signOut: () => Promise<void>;
  /** Clear any auth error. */
  clearError: () => void;
};

export const PACK_VIEWER_USER_ID_KEY = "avana_pack_viewer_user_id";

const AuthContext = createContext<AuthState | null>(null);

/**
 * Safely cleans up all user-specific and sensitive clinical Pocket caches.
 * Cancels active in-flight queries first to ensure aborted promises cannot repopulate stale data,
 * then purges sensitive cached queries and resets the ETag registry.
 */
export function cleanupUserSessionCache(
  queryClient: ReturnType<typeof useQueryClient> | null,
): void {
  if (queryClient) {
    try {
      // 1. Cancel in-flight queries immediately
      void queryClient.cancelQueries({ queryKey: ["pocket"] });
      void queryClient.cancelQueries({ queryKey: ["my-courses"] });
      void queryClient.cancelQueries({ queryKey: ["daily-study-plan"] });
      void queryClient.cancelQueries({ queryKey: ["study-plans"] });
      void queryClient.cancelQueries({ queryKey: ["me"] });
      void queryClient.cancelQueries({ queryKey: ["admin"] });
      void queryClient.cancelQueries({ queryKey: ["teacher"] });

      // 2. Remove sensitive queries from React Query cache
      queryClient.removeQueries({ queryKey: ["pocket"] });
      queryClient.removeQueries({ queryKey: ["my-courses"] });
      queryClient.removeQueries({ queryKey: ["daily-study-plan"] });
      queryClient.removeQueries({ queryKey: ["study-plans"] });
      queryClient.removeQueries({ queryKey: ["me"] });
      queryClient.removeQueries({ queryKey: ["admin"] });
      queryClient.removeQueries({ queryKey: ["teacher"] });
    } catch {
      // Ignore if queryClient is unavailable
    }
  }

  // 3. Clear Pocket ETag registry
  try {
    resetPocketEtagRegistry();
  } catch {
    // Ignore in non-browser contexts
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  let queryClient: ReturnType<typeof useQueryClient> | null = null;
  try {
    queryClient = useQueryClient();
  } catch {
    // Outside QueryClientProvider in some unit tests
  }

  const [user, setUser] = useState<UserResource | null>(null);
  const currentUserIdRef = useRef<string | null>(null);
  const [memberships, setMemberships] = useState<UserMembership[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * Synchronously purges previous user's sensitive queries before updating state
   * to ensure no render window where the new user identity can read cached sensitive data.
   */
  const setAuthenticatedUser = useCallback(
    (nextUser: UserResource | null) => {
      const prevId = currentUserIdRef.current;
      const nextId = nextUser?.id ?? null;

      if (prevId && prevId !== nextId) {
        cleanupUserSessionCache(queryClient);
      }
      if (typeof window !== "undefined") {
        try {
          if (nextId) {
            window.localStorage?.setItem(PACK_VIEWER_USER_ID_KEY, nextId);
          }
        } catch {
          // Ignore storage errors (e.g. private browsing restrictions)
        }
      }
      currentUserIdRef.current = nextId;
      setUser(nextUser);
    },
    [queryClient],
  );

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Defense-in-depth watcher for any external user ID transition
  useEffect(() => {
    const nextId = user?.id ?? null;
    if (currentUserIdRef.current && currentUserIdRef.current !== nextId) {
      cleanupUserSessionCache(queryClient);
      currentUserIdRef.current = nextId;
    }
  }, [user?.id, queryClient]);

  // Cross-tab sign-out & account-switch synchronization (never deletes IndexedDB offline packs).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key !== PACK_VIEWER_USER_ID_KEY && ev.key !== null) return;
      const nextId = ev.newValue?.trim() || null;
      const shouldClear =
        nextId === null ||
        (currentUserIdRef.current !== null &&
          currentUserIdRef.current !== nextId);
      if (!shouldClear) return;
      cleanupUserSessionCache(queryClient);
      currentUserIdRef.current = null;
      setUser(null);
      setMemberships([]);
      setError(null);
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [queryClient]);

  // Stable API references across renders (useRef to avoid infinite loops)
  const authApiRef = useRef(
    createAuthApi(createApiClient({ baseUrl: getApiBaseUrl() })),
  );
  const authApi = authApiRef.current;

  const clearError = useCallback(() => setError(null), []);

  /**
   * Fetch current user. Called on mount and after sign-in.
   * A 401 response simply means no session — not an error state.
   */
  const fetchMe = useCallback(async () => {
    try {
      const response = await authApi.getMe();
      if (!isMountedRef.current) return;
      setAuthenticatedUser(response.user);
      setMemberships(response.memberships ?? []);
      setError(null);
    } catch (err) {
      if (!isMountedRef.current) return;
      if (
        err instanceof ApiError &&
        (err.code === "unauthorized" || err.code === "not_found")
      ) {
        // Not signed in — if in Local Worker environment and not manually logged out, attempt worker auto-login
        const isManuallyLoggedOut =
          typeof window !== "undefined" &&
          window.sessionStorage?.getItem("avana_worker_logged_out") === "true";

        if (!isManuallyLoggedOut) {
          try {
            const autoLoginRes = await authApi.workerAutoLogin();
            if (!isMountedRef.current) return;
            setAuthenticatedUser(autoLoginRes.user);
            setMemberships(autoLoginRes.memberships ?? []);
            setError(null);
            return;
          } catch {
            // Auto-login unavailable (e.g. 403 Forbidden in non-worker/production environments)
          }
        }

        if (typeof window !== "undefined") {
          try {
            window.localStorage?.removeItem(PACK_VIEWER_USER_ID_KEY);
          } catch {
            // Ignore storage errors
          }
        }
        setAuthenticatedUser(null);
        setMemberships([]);
        setError(null);
      } else {
        // Real error
        setAuthenticatedUser(null);
        setMemberships([]);
        setError(err instanceof ApiError ? err.message : "Failed to load user");
      }
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [authApi, setAuthenticatedUser]);

  // Check auth state on mount
  useEffect(() => {
    void fetchMe();
  }, [fetchMe]);

  const workerAutoLogin = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    if (typeof window !== "undefined") {
      window.sessionStorage?.removeItem("avana_worker_logged_out");
    }
    try {
      const response = await authApi.workerAutoLogin();
      setAuthenticatedUser(response.user);
      setMemberships(response.memberships ?? []);
      return response;
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "ورود خودکار ورکر با خطا مواجه شد.";
      setError(message);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [authApi, setAuthenticatedUser]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      setIsLoading(true);
      setError(null);
      if (typeof window !== "undefined") {
        window.sessionStorage?.removeItem("avana_worker_logged_out");
      }
      try {
        const response = await authApi.signIn(email, password);
        setAuthenticatedUser(response.user);
        setMemberships(response.memberships ?? []);
        return response;
      } catch (err) {
        const rawMessage =
          err instanceof ApiError ? err.message : "ورود به حساب کاربری با خطا مواجه شد.";
        const message =
          rawMessage === "Email domain not allowed"
            ? "دامنه ایمیل مجاز نیست."
            : rawMessage;
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [authApi, setAuthenticatedUser],
  );

  const sendPhoneLoginOtp = useCallback(
    async (phoneNumber: string) => {
      setError(null);
      try {
        await authApi.sendPhoneLoginOtp(phoneNumber);
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : "ارسال کد تأیید ورود با خطا مواجه شد.";
        setError(message);
        throw err;
      }
    },
    [authApi],
  );

  const verifyPhoneLoginOtp = useCallback(
    async (phoneNumber: string, code: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await authApi.verifyPhoneLoginOtp(phoneNumber, code);
        setAuthenticatedUser(response.user);
        setMemberships(response.memberships ?? []);
        return response;
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : "تأیید کد ورود با خطا مواجه شد.";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [authApi, setAuthenticatedUser],
  );

  const signUp = useCallback(
    async (
      email: string,
      password: string,
      name?: string,
      phoneNumber?: string,
      firstName?: string,
      lastName?: string,
      referralCode?: string,
      major?: string,
      university?: string,
      faculty?: string,
      department?: string,
      role?: string,
      autoSendVerification = false,
    ) => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await authApi.signUp(
          email,
          password,
          name,
          phoneNumber,
          firstName,
          lastName,
          referralCode,
          major,
          university,
          faculty,
          department,
          role,
          autoSendVerification,
        );
        setAuthenticatedUser(response.user);
        setMemberships(response.memberships ?? []);
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "ثبت‌نام حساب کاربری با خطا مواجه شد.";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [authApi, setAuthenticatedUser],
  );

  const sendVerification = useCallback(
    async (channel: VerificationChannel) => {
      setError(null);
      try {
        await authApi.sendVerification(channel);
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "ارسال کد تأیید با خطا مواجه شد.";
        setError(message);
        throw err;
      }
    },
    [authApi],
  );

  const verifyChannel = useCallback(
    async (channel: VerificationChannel, code: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await authApi.verifyChannel(channel, code);
        setUser(response.user);
        setMemberships(response.memberships ?? []);
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "تأیید کد با خطا مواجه شد.";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [authApi],
  );

  const verifyEmail = useCallback(
    async (code: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await authApi.verifyEmail(code);
        setUser(response.user);
        setMemberships(response.memberships ?? []);
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "تأیید ایمیل با خطا مواجه شد.";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [authApi],
  );

  const resendVerification = useCallback(
    async (email?: string) => {
      setError(null);
      try {
        await authApi.resendVerification(email);
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "ارسال مجدد کد با خطا مواجه شد.";
        setError(message);
        throw err;
      }
    },
    [authApi],
  );

  const forgotPassword = useCallback(
    async (email: string) => {
      try {
        return await authApi.forgotPassword(email);
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : "ارسال لینک بازیابی رمز عبور با خطا مواجه شد.";
        setError(message);
        throw err;
      }
    },
    [authApi],
  );

  const resetPassword = useCallback(
    async (token: string, password: string) => {
      try {
        return await authApi.resetPassword(token, password);
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : "تغییر رمز عبور با خطا مواجه شد.";
        setError(message);
        throw err;
      }
    },
    [authApi],
  );

  const updateProfile = useCallback(
    async (
      firstName?: string,
      lastName?: string,
      name?: string,
      major?: string | null,
      university?: string | null,
      faculty?: string | null,
      department?: string | null,
      phoneNumber?: string | null,
      email?: string,
    ) => {
      setIsLoading(true);
      setError(null);
      try {
        const response = await authApi.updateProfile({
          firstName,
          lastName,
          name,
          major,
          university,
          faculty,
          department,
          phoneNumber,
          email,
        });
        setUser(response.user);
        if (response.memberships) {
          setMemberships(response.memberships);
        }
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "ویرایش مشخصات با خطا مواجه شد.";
        setError(message);
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [authApi],
  );

  const signOut = useCallback(async () => {
    if (typeof window !== "undefined") {
      window.sessionStorage?.setItem("avana_worker_logged_out", "true");
      try {
        // Clear active viewer user marker WITHOUT deleting offline IndexedDB packs.
        window.localStorage?.removeItem(PACK_VIEWER_USER_ID_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    // Synchronously cancel in-flight queries and purge sensitive caches before anything else
    cleanupUserSessionCache(queryClient);
    currentUserIdRef.current = null;
    setUser(null);
    setMemberships([]);
    setError(null);

    try {
      await authApi.signOut();
    } catch {
      // Even if the API call fails, local state and sensitive cache are already purged
    }
  }, [authApi, queryClient]);

  const isEmailVerified = user ? user.emailVerified === true : false;
  const isPhoneVerified = user ? user.phoneVerified === true : false;
  const isVerified = user
    ? Boolean(user.isVerified ?? (user.emailVerified || user.phoneVerified))
    : false;

  const value: AuthState = {
    user,
    memberships,
    isLoading,
    error,
    isAuthenticated: user !== null,
    isEmailVerified,
    isPhoneVerified,
    isVerified,
    signIn,
    workerAutoLogin,
    sendPhoneLoginOtp,
    verifyPhoneLoginOtp,
    signUp,
    sendVerification,
    verifyChannel,
    verifyEmail,
    resendVerification,
    forgotPassword,
    resetPassword,
    updateProfile,
    signOut,
    clearError,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Hook to access auth state. Must be used within an AuthProvider.
 */
export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) {
    return {
      user: null,
      memberships: [],
      isLoading: false,
      error: null,
      isAuthenticated: false,
      isEmailVerified: false,
      isPhoneVerified: false,
      isVerified: false,
      signIn: async () => {},
      workerAutoLogin: async () => {},
      sendPhoneLoginOtp: async () => {},
      verifyPhoneLoginOtp: async () => {},
      signUp: async () => {},
      sendVerification: async () => {},
      verifyChannel: async () => {},
      verifyEmail: async () => {},
      resendVerification: async () => {},
      forgotPassword: async () => ({ message: "" }),
      resetPassword: async () => ({ message: "" }),
      updateProfile: async () => {},
      signOut: async () => {},
      clearError: () => {},
    };
  }
  return context;
}
