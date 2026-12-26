import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { AuthProvider, PACK_VIEWER_USER_ID_KEY, useAuth } from "../providers/AuthProvider";

const getMeMock = vi.fn();
const signOutMock = vi.fn();
const workerAutoLoginMock = vi.fn();

vi.mock("../lib/api/auth.js", () => ({
  createAuthApi: () => ({
    getMe: getMeMock,
    signOut: signOutMock,
    workerAutoLogin: workerAutoLoginMock,
  }),
}));

function AuthProbe() {
  const { user, isAuthenticated, isLoading } = useAuth();
  if (isLoading) return <div>loading</div>;
  return (
    <div>
      <span data-testid="auth-state">{isAuthenticated ? "in" : "out"}</span>
      <span data-testid="auth-user">{user?.id ?? "none"}</span>
    </div>
  );
}

describe("AuthProvider cross-tab sign-out & account-switch sync", () => {
  const storageMap = new Map<string, string>();

  beforeEach(() => {
    storageMap.clear();
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
        clear: () => {
          storageMap.clear();
        },
      },
    });
    getMeMock.mockReset();
    signOutMock.mockReset();
    workerAutoLoginMock.mockReset();
  });

  it("clears in-memory auth state immediately when another tab removes PACK_VIEWER_USER_ID_KEY", async () => {
    getMeMock.mockResolvedValue({
      user: {
        id: "user-a",
        email: "a@avana.test",
        name: "User A",
        role: "student",
        emailVerified: true,
        phoneVerified: false,
        isVerified: true,
      },
      memberships: [],
    });

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-state")).toHaveTextContent("in");
    });
    expect(screen.getByTestId("auth-user")).toHaveTextContent("user-a");
    expect(window.localStorage.getItem(PACK_VIEWER_USER_ID_KEY)).toBe("user-a");

    // Simulate Tab A signing out (removes PACK_VIEWER_USER_ID_KEY -> StorageEvent in Tab B)
    act(() => {
      window.localStorage.removeItem(PACK_VIEWER_USER_ID_KEY);
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: PACK_VIEWER_USER_ID_KEY,
          oldValue: "user-a",
          newValue: null,
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-state")).toHaveTextContent("out");
      expect(screen.getByTestId("auth-user")).toHaveTextContent("none");
    });
  });

  it("clears stale user A state when another tab switches PACK_VIEWER_USER_ID_KEY to user B", async () => {
    getMeMock.mockResolvedValue({
      user: {
        id: "user-a",
        email: "a@avana.test",
        name: "User A",
        role: "student",
        emailVerified: true,
        phoneVerified: false,
        isVerified: true,
      },
      memberships: [],
    });

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-user")).toHaveTextContent("user-a");
    });

    act(() => {
      window.localStorage.setItem(PACK_VIEWER_USER_ID_KEY, "user-b");
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: PACK_VIEWER_USER_ID_KEY,
          oldValue: "user-a",
          newValue: "user-b",
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-state")).toHaveTextContent("out");
      expect(screen.getByTestId("auth-user")).toHaveTextContent("none");
    });
  });
});
