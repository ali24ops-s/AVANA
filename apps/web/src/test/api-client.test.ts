/**
 * API Client tests.
 *
 * Tests the typed API client's error handling, request formatting,
 * and response parsing behavior.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";
import { createApiClient, generateUUID, downloadBlob } from "../lib/api/client.js";
import { ApiError } from "../lib/api/errors.js";

describe("API Client", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("error handling", () => {
    it("throws ApiError on 401 unauthorized response", async () => {
      const mockResponse = {
        ok: false,
        status: 401,
        json: () =>
          Promise.resolve({
            request_id: "test-request-id",
            error: {
              code: "unauthorized",
              message: "Not signed in",
            },
          }),
      } as Response;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mockResponse);

      const client = createApiClient({ baseUrl: "" });
      await expect(client.get("/v1/me")).rejects.toThrow(ApiError);
    });

    it("throws ApiError with correct error code and message", async () => {
      const mockResponse = {
        ok: false,
        status: 404,
        json: () =>
          Promise.resolve({
            request_id: "test-request-id",
            error: {
              code: "not_found",
              message: "Course not found",
            },
          }),
      } as Response;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mockResponse);

      const client = createApiClient({ baseUrl: "" });
      try {
        await client.get("/v1/organizations/org/courses/course");
      } catch (err) {
        expect(err).toBeInstanceOf(ApiError);
        expect((err as ApiError).code).toBe("not_found");
        expect((err as ApiError).message).toBe("Course not found");
        expect((err as ApiError).requestId).toBe("test-request-id");
      }
    });

    it("throws ApiError on 500 internal error", async () => {
      const mockResponse = {
        ok: false,
        status: 500,
        json: () =>
          Promise.resolve({
            request_id: "test-request-id",
            error: {
              code: "internal_error",
              message: "Internal error",
            },
          }),
      } as Response;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mockResponse);

      const client = createApiClient({ baseUrl: "" });
      await expect(client.get("/v1/health")).rejects.toThrow(ApiError);
    });

    it("converts ErrorEnvelope to ApiError when Response has no headers property", async () => {
      const mockResponse = {
        ok: false,
        status: 403,
        json: () =>
          Promise.resolve({
            request_id: "safe-req-123",
            error: {
              code: "forbidden",
              message: "Access denied",
            },
          }),
      } as Response;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mockResponse);

      const client = createApiClient({ baseUrl: "" });
      let thrownError: unknown;
      try {
        await client.get("/v1/protected");
      } catch (err) {
        thrownError = err;
      }
      expect(thrownError).toBeInstanceOf(ApiError);
      expect((thrownError as ApiError).code).toBe("forbidden");
      expect((thrownError as ApiError).message).toBe("Access denied");
      expect((thrownError as ApiError).requestId).toBe("safe-req-123");
    });

    it("maps AbortError or timeout to ApiError with timeout code and isTimeout helper", async () => {
      const abortError = new DOMException("The operation was aborted", "AbortError");
      vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

      const client = createApiClient({ baseUrl: "" });
      let thrownError: unknown;
      try {
        await client.get("/v1/courses");
      } catch (err) {
        thrownError = err;
      }
      expect(thrownError).toBeInstanceOf(ApiError);
      const apiErr = thrownError as ApiError;
      expect(apiErr.code).toBe("timeout");
      expect(apiErr.isTimeout).toBe(true);
      expect(apiErr.isNetworkError).toBe(false);
      expect(apiErr.message).toBe("مهلت زمانی درخواست به پایان رسید. لطفاً دوباره تلاش کنید.");
    });

    it("rethrows original AbortError when request signal is aborted", async () => {
      const controller = new AbortController();
      const abortError = new DOMException("The user aborted a request.", "AbortError");
      vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);
      controller.abort();

      const client = createApiClient({ baseUrl: "" });
      let thrownError: unknown;
      try {
        await client.get("/v1/pocket/search/suggestions", {
          params: { q: "asp" },
          signal: controller.signal,
        });
      } catch (err) {
        thrownError = err;
      }

      expect(thrownError).toBe(abortError);
      expect(thrownError).not.toBeInstanceOf(ApiError);
      expect((thrownError as DOMException).name).toBe("AbortError");
    });

    it("maps TimeoutError DOMException to ApiError with timeout code", async () => {
      const timeoutError = new DOMException("The operation timed out.", "TimeoutError");
      vi.spyOn(globalThis, "fetch").mockRejectedValue(timeoutError);

      const client = createApiClient({ baseUrl: "" });
      let thrownError: unknown;
      try {
        await client.get("/v1/courses");
      } catch (err) {
        thrownError = err;
      }

      expect(thrownError).toBeInstanceOf(ApiError);
      const apiErr = thrownError as ApiError;
      expect(apiErr.code).toBe("timeout");
      expect(apiErr.isTimeout).toBe(true);
    });

    it("maps fetch network disconnect or failure to ApiError with service_unavailable code and isNetworkError helper", async () => {
      const networkError = new TypeError("Failed to fetch");
      vi.spyOn(globalThis, "fetch").mockRejectedValue(networkError);

      const client = createApiClient({ baseUrl: "" });
      let thrownError: unknown;
      try {
        await client.get("/v1/courses");
      } catch (err) {
        thrownError = err;
      }
      expect(thrownError).toBeInstanceOf(ApiError);
      const apiErr = thrownError as ApiError;
      expect(apiErr.code).toBe("service_unavailable");
      expect(apiErr.isNetworkError).toBe(true);
      expect(apiErr.isTimeout).toBe(false);
      expect(apiErr.message).toBe("خطا در برقراری ارتباط با سرور. لطفاً اتصال اینترنت خود را بررسی کنید.");
    });

    it("handles 204 no content responses", async () => {
      const mockResponse = {
        ok: true,
        status: 204,
        json: () => Promise.resolve(""),
      } as Response;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mockResponse);

      const client = createApiClient({ baseUrl: "" });
      const result = await client.post<void>("/v1/auth/sign-out");
      expect(result).toBeUndefined();
    });

    it("includes credentials option for cookie-based auth", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(
        (_input: RequestInfo | URL) => {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                request_id: "test",
                user: { id: "1", email: "test@example.com", role: "student" },
              }),
          } as Response);
        },
      );

      const client = createApiClient({ baseUrl: "http://localhost:3000" });
      await client.get("/v1/me");

      // Verify credentials option was passed
      expect(vi.mocked(fetch)).toHaveBeenCalledWith(
        "http://localhost:3000/v1/me",
        expect.objectContaining({
          credentials: "include",
        }),
      );
    });

    it("sends CSRF token for state-changing requests", async () => {
      let capturedInit: RequestInit | undefined;
      vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
        capturedInit = init;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              request_id: "test",
            }),
        } as Response);
      });

      const client = createApiClient({
        baseUrl: "",
        csrfToken: "test-csrf-token",
      });
      await client.post("/v1/auth/sign-out");

      // Verify CSRF header was sent
      expect(capturedInit?.headers).toEqual(
        expect.objectContaining({
          "x-csrf-token": "test-csrf-token",
        }),
      );
    });

    it("sends x-request-id header with every request", async () => {
      let capturedInit: RequestInit | undefined;
      vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
        capturedInit = init;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              request_id: "test",
            }),
        } as Response);
      });

      const client = createApiClient({ baseUrl: "" });
      await client.get("/v1/health");

      expect(capturedInit?.headers).toEqual(
        expect.objectContaining({
          "x-request-id": expect.any(String),
        }),
      );
    });

    describe("FormData and multipart upload handling", () => {
      it("sends CSRF token automatically in FormData requests and preserves credentials", async () => {
        let capturedInit: RequestInit | undefined;
        vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
          capturedInit = init;
          return Promise.resolve({
            ok: true,
            status: 201,
            json: () => Promise.resolve({ document_id: "doc-123" }),
          } as Response);
        });

        const client = createApiClient({
          baseUrl: "",
          csrfToken: "csrf-token-abc",
        });

        const formData = new FormData();
        formData.append("file", new Blob(["sample"]), "sample.pdf");

        const result = await client.postFormData<{ document_id: string }>(
          "/v1/organizations/org-1/documents",
          formData,
        );

        expect(result).toEqual({ document_id: "doc-123" });
        expect(capturedInit?.credentials).toBe("include");
        expect(capturedInit?.headers).toEqual(
          expect.objectContaining({
            "x-csrf-token": "csrf-token-abc",
          }),
        );
      });

      it("does not set Content-Type header manually for FormData requests", async () => {
        let capturedInit: RequestInit | undefined;
        vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
          capturedInit = init;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ success: true }),
          } as Response);
        });

        const client = createApiClient({ baseUrl: "" });
        const formData = new FormData();
        formData.append("key", "value");

        await client.postFormData("/v1/upload", formData);

        const headers = capturedInit?.headers as Record<string, string>;
        expect(headers["Content-Type"]).toBeUndefined();
        expect(headers["content-type"]).toBeUndefined();
      });

      it("passes FormData directly to fetch body without JSON.stringify", async () => {
        let capturedInit: RequestInit | undefined;
        vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
          capturedInit = init;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ success: true }),
          } as Response);
        });

        const client = createApiClient({ baseUrl: "" });
        const formData = new FormData();
        formData.append("file", new Blob(["content"]), "test.docx");

        await client.post("/v1/upload", formData);

        expect(capturedInit?.body).toBe(formData);
        expect(typeof capturedInit?.body).not.toBe("string");
      });

      it("preserves x-request-id on FormData requests", async () => {
        let capturedInit: RequestInit | undefined;
        vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
          capturedInit = init;
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ success: true }),
          } as Response);
        });

        const client = createApiClient({ baseUrl: "" });
        const formData = new FormData();
        formData.append("file", new Blob(["data"]));

        await client.postFormData("/v1/upload", formData);

        const headers = capturedInit?.headers as Record<string, string>;
        expect(headers["x-request-id"]).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        );
      });

      it("bootstraps CSRF token via /v1/auth/session when token is missing from cookie", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
          const url = String(input);
          calls.push({ url, init });
          if (url.endsWith("/v1/auth/session")) {
            // Simulate cookie being set on session call
            Object.defineProperty(document, "cookie", {
              writable: true,
              value: "avana_csrf=bootstrapped-csrf-token",
            });
            return Promise.resolve({
              ok: true,
              status: 200,
              json: () => Promise.resolve({ user: { id: "1" } }),
            } as Response);
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ ok: true }),
          } as Response);
        });

        // Ensure document.cookie is empty initially
        Object.defineProperty(document, "cookie", {
          writable: true,
          value: "",
        });

        const client = createApiClient({ baseUrl: "http://localhost:3000" });
        const formData = new FormData();
        formData.append("data", "hello");

        await client.postFormData("/v1/upload", formData);

        // Verify /v1/auth/session was called to bootstrap CSRF
        expect(calls[0].url).toBe("http://localhost:3000/v1/auth/session");
        // Verify subsequent upload request has the bootstrapped CSRF token
        const uploadCall = calls[1];
        expect((uploadCall.init?.headers as Record<string, string>)["x-csrf-token"]).toBe(
          "bootstrapped-csrf-token",
        );
      });
    });
  });

  describe("response parsing", () => {
    it("returns parsed JSON on successful response", async () => {
      const mockResponse = {
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            request_id: "test-request-id",
            user: {
              id: "user-1",
              email: "test@example.com",
              role: "student",
            },
          }),
      } as Response;
      vi.spyOn(globalThis, "fetch").mockResolvedValue(mockResponse);

      const client = createApiClient({ baseUrl: "" });
      const result = await client.get("/v1/me");
      expect(result).toEqual({
        request_id: "test-request-id",
        user: { id: "user-1", email: "test@example.com", role: "student" },
      });
    });
  });

  describe("insecure HTTP context (crypto.randomUUID is undefined)", () => {
    it("generates valid UUID when crypto.randomUUID is undefined", () => {
      const originalRandomUUID = globalThis.crypto.randomUUID;
      // Simulate insecure context (Safari / Chrome over HTTP IP)
      // @ts-expect-error simulating insecure context
      delete globalThis.crypto.randomUUID;

      try {
        const id = generateUUID();
        expect(typeof id).toBe("string");
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
      } finally {
        globalThis.crypto.randomUUID = originalRandomUUID;
      }
    });

    it("makes API requests successfully in insecure HTTP context without throwing TypeError", async () => {
      const originalRandomUUID = globalThis.crypto.randomUUID;
      // @ts-expect-error simulating insecure context
      delete globalThis.crypto.randomUUID;

      let capturedInit: RequestInit | undefined;
      vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
        capturedInit = init;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              request_id: "insecure-test",
            }),
        } as Response);
      });

      try {
        const client = createApiClient({ baseUrl: "" });
        const result = await client.post("/v1/auth/sign-in", {
          email: "test@example.com",
          password: "password123",
        });

        expect(result).toEqual({ request_id: "insecure-test" });
        expect(capturedInit?.headers).toBeDefined();
        const headers = capturedInit?.headers as Record<string, string>;
        expect(headers["x-request-id"]).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
        );
      } finally {
        globalThis.crypto.randomUUID = originalRandomUUID;
      }
    });
  });

  describe("Blob and binary download handling (postBlob / getBlob / downloadBlob)", () => {
    it("postBlob sends credentials: include, x-csrf-token, and parses binary blob with RFC 6266 filename", async () => {
      let capturedInit: RequestInit | undefined;
      const persianFilename = "ارائه_فارماکولوژی_بالینی.pdf";
      const encoded = encodeURIComponent(persianFilename);
      const mockBlob = new Blob(["%PDF-1.4 binary content"], { type: "application/pdf" });

      vi.spyOn(globalThis, "fetch").mockImplementation((_, init) => {
        capturedInit = init;
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({
            "content-type": "application/pdf",
            "content-disposition": `attachment; filename="fallback.pdf"; filename*=UTF-8''${encoded}`,
          }),
          blob: () => Promise.resolve(mockBlob),
        } as unknown as Response);
      });

      const client = createApiClient({
        baseUrl: "http://localhost:3000",
        csrfToken: "active-csrf-test-token",
      });

      const result = await client.postBlob("/v1/presentation/projects/proj-123/export-pdf", {
        options: { includeSpeechText: true },
      });

      expect(capturedInit?.method).toBe("POST");
      expect(capturedInit?.credentials).toBe("include");
      expect(capturedInit?.headers).toEqual(
        expect.objectContaining({
          "x-csrf-token": "active-csrf-test-token",
          "Content-Type": "application/json",
          "x-request-id": expect.any(String),
        }),
      );
      expect(capturedInit?.body).toBe(JSON.stringify({ options: { includeSpeechText: true } }));

      expect(result.blob).toBe(mockBlob);
      expect(result.filename).toBe(persianFilename);
      expect(result.contentType).toBe("application/pdf");
    });

    it("postBlob throws typed ApiError when server returns 403 CSRF token missing", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: false,
        status: 403,
        headers: new Headers({ "content-type": "application/json" }),
        text: () =>
          Promise.resolve(
            JSON.stringify({
              request_id: "req-csrf-err",
              error: {
                code: "forbidden",
                message: "CSRF token missing",
              },
            }),
          ),
      } as unknown as Response);

      const client = createApiClient({ baseUrl: "" });
      let thrown: unknown;
      try {
        await client.postBlob("/v1/presentation/projects/proj-123/export-pdf", {});
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(ApiError);
      expect((thrown as ApiError).code).toBe("forbidden");
      expect((thrown as ApiError).message).toBe("CSRF token missing");
      expect((thrown as ApiError).requestId).toBe("req-csrf-err");
    });

    it("downloadBlob creates anchor, clicks, and cleans up object URL", () => {
      const mockBlob = new Blob(["mock pdf"], { type: "application/pdf" });
      const createObjectURLMock = vi.fn().mockReturnValue("blob:http://localhost/test-uuid");
      const revokeObjectURLMock = vi.fn();
      window.URL.createObjectURL = createObjectURLMock;
      window.URL.revokeObjectURL = revokeObjectURLMock;

      const mockAnchor = {
        href: "",
        download: "",
        click: vi.fn(),
      };
      const createElementSpy = vi.spyOn(window.document, "createElement").mockReturnValue(mockAnchor as any);
      const appendChildSpy = vi.spyOn(window.document.body, "appendChild").mockImplementation(() => mockAnchor as any);
      const removeChildSpy = vi.spyOn(window.document.body, "removeChild").mockImplementation(() => mockAnchor as any);

      downloadBlob(mockBlob, "ارائه.pdf");

      expect(createObjectURLMock).toHaveBeenCalledWith(mockBlob);
      expect(mockAnchor.href).toBe("blob:http://localhost/test-uuid");
      expect(mockAnchor.download).toBe("ارائه.pdf");
      expect(mockAnchor.click).toHaveBeenCalledTimes(1);
      expect(removeChildSpy).toHaveBeenCalledWith(mockAnchor);
      expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:http://localhost/test-uuid");

      createElementSpy.mockRestore();
      appendChildSpy.mockRestore();
      removeChildSpy.mockRestore();
    });
  });
});
