import {
  isPlayWorkerResponse,
  isWorkerIdentity,
  type PlayRequest,
  type WorkerIdentity,
  type WorkerResponse,
} from './protocol';

export class WorkerRequestError extends Error {
  constructor(
    message: string,
    readonly recoverable = true,
  ) {
    super(message);
    this.name = 'WorkerRequestError';
  }
}

function matchesIdentity(value: unknown, identity: WorkerIdentity): boolean {
  return (
    isWorkerIdentity(value) &&
    value.requestId === identity.requestId &&
    value.gameId === identity.gameId &&
    value.fen === identity.fen
  );
}

export class PlayWorkerClient {
  private worker: Worker | null = null;

  constructor(private readonly createWorker: () => Worker) {}

  async request(
    request: PlayRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Extract<WorkerResponse, { mode: 'play' }>> {
    if (signal?.aborted) throw new WorkerRequestError('Worker request was cancelled.', false);
    let worker: Worker;
    try {
      worker = this.worker ?? (this.worker = this.createWorker());
    } catch (error) {
      throw new WorkerRequestError(
        error instanceof Error ? `Worker initialization failed: ${error.message}` : 'Worker initialization failed.',
      );
    }

    try {
      return await this.requestOnWorker(worker, request, timeoutMs, signal);
    } catch (error) {
      if (error instanceof WorkerRequestError && error.recoverable) {
        this.restart(worker);
      }
      throw error;
    }
  }

  restart(expectedWorker?: Worker): void {
    if (expectedWorker && this.worker !== expectedWorker) return;
    this.dispose();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  private requestOnWorker(
    worker: Worker,
    request: PlayRequest,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<Extract<WorkerResponse, { mode: 'play' }>> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error?: WorkerRequestError, response?: Extract<WorkerResponse, { mode: 'play' }>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        worker.removeEventListener('messageerror', onMessageError);
        signal?.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else if (response) resolve(response);
      };
      const onMessage: EventListener = (event) => {
        const data = (event as MessageEvent<unknown>).data;
        if (!matchesIdentity(data, request)) return;
        if (!isPlayWorkerResponse(data, request)) {
          finish(new WorkerRequestError('Worker returned a malformed play response.'));
          return;
        }
        finish(undefined, data);
      };
      const onError: EventListener = (event) => {
        const errorEvent = event as ErrorEvent;
        errorEvent.preventDefault();
        finish(new WorkerRequestError(errorEvent.message || 'Worker runtime error.'));
      };
      const onMessageError: EventListener = () => {
        finish(new WorkerRequestError('Worker response could not be deserialized.'));
      };
      const onAbort = () => finish(new WorkerRequestError('Worker request was cancelled.', false));
      const timer = setTimeout(
        () => finish(new WorkerRequestError('Worker request timed out.')),
        Math.max(1, timeoutMs),
      );

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onMessageError);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        worker.postMessage(request);
      } catch (error) {
        finish(
          new WorkerRequestError(
            error instanceof Error ? `Worker request could not be posted: ${error.message}` : 'Worker request could not be posted.',
          ),
        );
      }
    });
  }
}
