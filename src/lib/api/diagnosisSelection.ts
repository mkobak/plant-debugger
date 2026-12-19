/**
 * Pure selection logic for the initial-diagnosis consensus calls,
 * extracted for unit testing.
 */

import type { GeminiCallResult } from './geminiCall';
import type { ModelKey } from './modelConfig';

export interface DiagnosisAttempt extends GeminiCallResult {
  modelKey: ModelKey;
}

export interface DiagnosisSelection {
  /** Attempts that completed with non-empty text. */
  successes: DiagnosisAttempt[];
  /** Failure reasons (rejections and empty responses), for logging. */
  failures: string[];
}

export function collectSuccessfulDiagnoses(
  settled: PromiseSettledResult<DiagnosisAttempt>[]
): DiagnosisSelection {
  const successes: DiagnosisAttempt[] = [];
  const failures: string[] = [];
  for (const result of settled) {
    if (result.status === 'rejected') {
      failures.push(
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason)
      );
    } else if (result.value.text.length === 0) {
      failures.push(
        `empty response (finish=${result.value.finishReason || 'unknown'}, block=${result.value.blockReason || 'none'})`
      );
    } else {
      successes.push(result.value);
    }
  }
  return { successes, failures };
}

/** Reported for a call that was still running when the quorum's grace
 *  period ended; the caller aborts it. */
export class SkippedSlowCallError extends Error {
  constructor(graceMs: number) {
    super(`skipped: still running ${graceMs}ms after quorum was reached`);
    this.name = 'SkippedSlowCallError';
  }
}

/**
 * Like Promise.allSettled, but stops waiting once `quorum` calls have
 * succeeded and a further `graceMs` has passed, so one slow call can't hold
 * up the whole step. Calls still running at that point are reported as
 * rejected with SkippedSlowCallError.
 */
export function settleWithQuorum<T>(
  promises: Promise<T>[],
  isSuccess: (value: T) => boolean,
  quorum: number,
  graceMs: number
): Promise<PromiseSettledResult<T>[]> {
  return new Promise((resolve) => {
    const results: Array<PromiseSettledResult<T> | undefined> = promises.map(
      () => undefined
    );
    let settledCount = 0;
    let successCount = 0;
    let finished = false;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(
        results.map(
          (r) =>
            r ?? {
              status: 'rejected',
              reason: new SkippedSlowCallError(graceMs),
            }
        )
      );
    };
    const check = () => {
      if (settledCount === promises.length) return finish();
      if (successCount >= quorum && !graceTimer) {
        graceTimer = setTimeout(finish, graceMs);
      }
    };

    promises.forEach((promise, i) => {
      promise.then(
        (value) => {
          if (finished) return;
          results[i] = { status: 'fulfilled', value };
          settledCount++;
          if (isSuccess(value)) successCount++;
          check();
        },
        (reason: unknown) => {
          if (finished) return;
          results[i] = { status: 'rejected', reason };
          settledCount++;
          check();
        }
      );
    });
    if (promises.length === 0) finish();
  });
}
