import { describe, expect, it, vi, beforeEach } from "vitest";
import type { DocumentId, OrganizationId, UserId } from "@avana/domain";
import { InMemoryGenerationJobStore } from "./test/in-memory-stores.js";

const { MockQueue, mockJobs } = vi.hoisted(() => {
  type StoredJob = {
    id: string;
    name: string;
    data: Record<string, unknown>;
    opts: Record<string, unknown>;
    state: "waiting" | "active" | "delayed" | "completed" | "failed";
    remove: ReturnType<typeof vi.fn>;
    getState: ReturnType<typeof vi.fn>;
  };

  const mockJobs = new Map<string, StoredJob>();

  class MockQueue {
    add = vi.fn(
      async (
        name: string,
        data: Record<string, unknown>,
        opts: Record<string, unknown> = {},
      ) => {
        const jobId = typeof opts.jobId === "string" ? opts.jobId : undefined;
        // Mirror BullMQ v5 Job.assertValidOpts custom jobId validation
        if (jobId && jobId.includes(":") && jobId.split(":").length !== 3) {
          throw new Error("Custom Id cannot contain :");
        }

        const id = jobId ?? `auto-${mockJobs.size + 1}`;
        const job: StoredJob = {
          id,
          name,
          data,
          opts,
          state: "waiting",
          getState: vi.fn(async () => job.state),
          remove: vi.fn(async () => {
            mockJobs.delete(id);
          }),
        };
        mockJobs.set(id, job);
        return job;
      },
    );

    getJob = vi.fn(async (id: string) => mockJobs.get(id) ?? undefined);
    close = vi.fn(async () => {});
  }

  return { MockQueue, mockJobs };
});

vi.mock("bullmq", async (importOriginal) => {
  const actual = await importOriginal<typeof import("bullmq")>();
  return {
    ...actual,
    Queue: MockQueue,
  };
});

import { BullMqGenerationQueue } from "./bullmq-queue.js";

describe("BullMqGenerationQueue.enqueueAudioExtractionJob", () => {
  const orgId = "11111111-1111-1111-1111-111111111111" as OrganizationId;
  const docId = "22222222-2222-2222-2222-222222222222" as DocumentId;
  const userId = "33333333-3333-3333-3333-333333333333" as UserId;

  let queue: BullMqGenerationQueue;
  let rawQueue: InstanceType<typeof MockQueue>;

  beforeEach(() => {
    mockJobs.clear();
    queue = new BullMqGenerationQueue({
      jobStore: new InMemoryGenerationJobStore(),
      connection: { url: "redis://127.0.0.1:6379" },
      queueName: "content_generate",
    });
    rawQueue = queue.getRawQueue() as unknown as InstanceType<typeof MockQueue>;
  });

  it("enqueues an extract_audio job with a colon-free jobId and valid payload", async () => {
    const result = await queue.enqueueAudioExtractionJob({
      requestId: "req-1",
      actorUserId: userId,
      actorRole: "platform_admin",
      actorGlobalRole: "platform_admin",
      organizationId: orgId,
      documentId: docId,
      reprocess: false,
    });

    expect(result.status).toBe("pending_extraction");
    expect(result.jobId).toBe(`extract-audio-${docId}`);
    expect(result.jobId).not.toContain(":");

    expect(rawQueue.add).toHaveBeenCalledTimes(1);
    const [jobName, jobData, jobOpts] = rawQueue.add.mock.calls[0]!;
    expect(jobName).toBe("extract_audio");
    expect(jobData).toMatchObject({
      jobId: `extract-audio-${docId}`,
      documentId: docId,
      organizationId: orgId,
      actorUserId: userId,
      actorRole: "platform_admin",
      reprocess: false,
    });
    expect(jobOpts).toMatchObject({
      jobId: `extract-audio-${docId}`,
      attempts: 2,
    });
  });

  it("prevents duplicate job enqueue when an active, waiting, or delayed job already exists", async () => {
    for (const activeState of ["waiting", "active", "delayed"] as const) {
      mockJobs.clear();
      rawQueue.add.mockClear();

      await queue.enqueueAudioExtractionJob({
        actorUserId: userId,
        actorRole: "platform_admin",
        organizationId: orgId,
        documentId: docId,
      });

      const existing = mockJobs.get(`extract-audio-${docId}`)!;
      existing.state = activeState;

      const second = await queue.enqueueAudioExtractionJob({
        actorUserId: userId,
        actorRole: "platform_admin",
        organizationId: orgId,
        documentId: docId,
      });

      expect(second).toEqual({
        jobId: `extract-audio-${docId}`,
        status: "pending_extraction",
      });
      expect(rawQueue.add).toHaveBeenCalledTimes(1);
      expect(existing.remove).not.toHaveBeenCalled();
    }
  });

  it("removes a previous failed/completed job and re-enqueues cleanly on retry/reprocess", async () => {
    await queue.enqueueAudioExtractionJob({
      actorUserId: userId,
      actorRole: "platform_admin",
      organizationId: orgId,
      documentId: docId,
    });

    const firstJob = mockJobs.get(`extract-audio-${docId}`)!;
    firstJob.state = "failed";

    const retryResult = await queue.enqueueAudioExtractionJob({
      actorUserId: userId,
      actorRole: "platform_admin",
      organizationId: orgId,
      documentId: docId,
      reprocess: true,
    });

    expect(firstJob.remove).toHaveBeenCalledTimes(1);
    expect(rawQueue.add).toHaveBeenCalledTimes(2);
    expect(retryResult).toEqual({
      jobId: `extract-audio-${docId}`,
      status: "pending_extraction",
    });
    expect(rawQueue.add.mock.calls[1]![1]).toMatchObject({
      documentId: docId,
      organizationId: orgId,
      reprocess: true,
    });
  });
});
