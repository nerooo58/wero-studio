import {
  Stage03PlanInput,
  buildLocalDirectorPlanChunkedAsync,
  sanitizeStage03WorkerInput,
} from './localPlanCore';
import { DirectorPlanRaw } from './types';

export type Stage03WorkerRequest =
  | {
      type: 'START';
      requestId: string;
      payload: Stage03PlanInput;
      timeoutMs?: number;
    }
  | {
      type: 'CANCEL';
      requestId: string;
    };

export type Stage03WorkerResponse =
  | {
      type: 'PROGRESS';
      requestId: string;
      percent: number;
      detail: string;
    }
  | {
      type: 'RESULT';
      requestId: string;
      plan: DirectorPlanRaw;
      elapsedMs: number;
    }
  | {
      type: 'ERROR';
      requestId: string;
      message: string;
      aborted?: boolean;
    };

interface WorkerGlobalLike {
  onmessage: ((event: MessageEvent<Stage03WorkerRequest>) => void) | null;
  postMessage: (message: Stage03WorkerResponse) => void;
}

const DEFAULT_WORKER_TIMEOUT_MS = 35_000;
const workerGlobal = globalThis as unknown as WorkerGlobalLike;
const activeControllers = new Map<string, AbortController>();

function yieldWorkerMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function handleWorkerRequest(req: Stage03WorkerRequest): Promise<void> {
  if (!req || typeof req !== 'object') return;

  if (req.type === 'CANCEL') {
    const ctrl = activeControllers.get(req.requestId);
    if (ctrl) {
      ctrl.abort();
      activeControllers.delete(req.requestId);
    }
    return;
  }

  if (req.type !== 'START') return;

  const { requestId, payload } = req;
  const timeoutMs = Math.max(
    1_000,
    Math.min(60_000, typeof req.timeoutMs === 'number' ? req.timeoutMs : DEFAULT_WORKER_TIMEOUT_MS)
  );
  const ctrl = new AbortController();
  activeControllers.set(requestId, ctrl);

  const startedAt = Date.now();
  let lastProgressSentAt = 0;
  let timedOut = false;

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);

  try {
    const safePayload = sanitizeStage03WorkerInput(payload);
    const plan = await buildLocalDirectorPlanChunkedAsync({
      ...safePayload,
      signal: ctrl.signal,
      sliceBudgetMs: 6,
      yieldFn: yieldWorkerMacrotask,
      onProgress: ({ percent, detail }) => {
        const now = Date.now();
        if (now - lastProgressSentAt < 280 && percent < 100) return;
        lastProgressSentAt = now;
        workerGlobal.postMessage({
          type: 'PROGRESS',
          requestId,
          percent,
          detail,
        });
      },
    });

    if (ctrl.signal.aborted) {
      workerGlobal.postMessage({
        type: 'ERROR',
        requestId,
        message: timedOut ? 'Stage 03 Worker süre sınırını aştı.' : 'İşlem iptal edildi.',
        aborted: !timedOut,
      });
      return;
    }

    workerGlobal.postMessage({
      type: 'RESULT',
      requestId,
      plan,
      elapsedMs: Date.now() - startedAt,
    });
  } catch (err) {
    const isAborted = ctrl.signal.aborted && !timedOut;
    const message = timedOut
      ? 'Stage 03 Worker süre sınırını aştı.'
      : err instanceof Error
        ? err.message
        : 'Stage 03 Worker planlama hatası.';
    workerGlobal.postMessage({
      type: 'ERROR',
      requestId,
      message,
      aborted: isAborted,
    });
  } finally {
    clearTimeout(timeoutHandle);
    activeControllers.delete(requestId);
  }
}

if (typeof workerGlobal.postMessage === 'function') {
  workerGlobal.onmessage = (event: MessageEvent<Stage03WorkerRequest>) => {
    void handleWorkerRequest(event.data);
  };
}
