// ==============================================================================
// Minimal in-process job queue.
// ------------------------------------------------------------------------------
// Firebase Spark plan has no Cloud Functions, so long-running work (AI analysis,
// PDF generation, email delivery) runs inside the API process. Jobs execute
// sequentially to avoid hammering the AI provider, and failures are recorded on
// the assessment instead of crashing the server.
//
// Limitation (documented in README): jobs are not persisted across restarts.
// For higher scale, move this queue to a durable provider (e.g. a worker
// process + Firestore-backed queue) without changing the service layer.
// ==============================================================================

type Job = () => Promise<void>;

const queue: Job[] = [];
let processing = false;

export function enqueueJob(job: Job): void {
  queue.push(job);
  void processQueue();
}

async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (queue.length > 0) {
      const job = queue.shift();
      if (!job) break;
      try {
        await job();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('[jobs] Job failed:', err);
      }
    }
  } finally {
    processing = false;
  }
}

/** Test helper: wait until the queue is drained. */
export async function drainJobs(): Promise<void> {
  while (queue.length > 0 || processing) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export function queueSize(): number {
  return queue.length;
}