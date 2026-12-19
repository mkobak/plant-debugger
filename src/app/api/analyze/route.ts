import { NextResponse } from 'next/server';
import { withApiRoute, withResolution } from '@/lib/api/withApiRoute';
import {
  geminiCall,
  isAbortError,
  isRetryableGeminiError,
} from '@/lib/api/geminiCall';
import {
  collectSuccessfulDiagnoses,
  settleWithQuorum,
  SkippedSlowCallError,
  type DiagnosisAttempt,
} from '@/lib/api/diagnosisSelection';
import {
  PLANT_IDENTIFICATION_PROMPT,
  createInitialDiagnosisPrompt,
  createRankAndQuestionsPrompt,
} from '@/lib/api/prompts';
import {
  diagnosisOpinionSchema,
  rankAndQuestionsSchema,
} from '@/lib/api/schemas';
import {
  parseOpinion,
  formatOpinion,
  fallbackRanking,
  type OpinionItem,
} from '@/lib/api/opinions';
import {
  parseRankAndQuestions,
  buildCaseNotes,
  type RankAndQuestions,
} from '@/lib/api/rankAndQuestions';
import { normalizePlantName } from '@/lib/api/plantName';
import type { ModelKey } from '@/lib/api/modelConfig';
import { PartMediaResolutionLevel, ThinkingLevel } from '@google/genai';
import { logger } from '@/lib/logger';

export const maxDuration = 60;

// Consensus: three parallel opinions, two from Helium (the stronger model) and
// one from 3.8 Flash. Sampling parameters stay at the model defaults (Google
// has deprecated temperature/top_p); diversity comes from mixing model
// generations, so a misread one model is prone to can be outvoted. All use LOW
// thinking (Helium at LOW: ~3-4s, ~350-500 thinking tokens; its predecessor
// Hydrogen at MEDIUM measured ~11s vs ~4-6s at LOW).
const CALL_CONFIGS: Array<{
  modelKey: ModelKey;
  thinkingLevel: ThinkingLevel;
  variant: string;
  timeoutMs: number;
}> = [
  {
    modelKey: 'modelHigh',
    thinkingLevel: ThinkingLevel.LOW,
    variant: 'heliumA',
    timeoutMs: 20_000,
  },
  {
    modelKey: 'modelHigh',
    thinkingLevel: ThinkingLevel.LOW,
    variant: 'heliumB',
    timeoutMs: 20_000,
  },
  {
    modelKey: 'modelMedium',
    thinkingLevel: ThinkingLevel.LOW,
    variant: 'flash',
    timeoutMs: 20_000,
  },
];

// Stop waiting once two opinions are in and the third has had this much
// longer: a slow straggler no longer sets the pace of the questions screen.
// 5s (was 2s) so the 3.8 Flash opinion, usually last behind the two Helium
// ones, still lands and keeps a second model generation in the consensus.
const OPINION_QUORUM = 2;
const OPINION_GRACE_MS = 5_000;

// Rank+questions runs on modelHigh (Helium): measured 2.4-4.9s with real
// reasoning (usually ~450-700 thinking tokens; Hydrogen took 4-7s) vs 5-10s
// and no thinking on 3.8 Flash at LOW
// for the same ~300-token output. A timed-out or Google-side 5xx attempt
// gets one retry, if enough of the request's time budget remains.
const RANK_TIMEOUT_MS = 12_000;
const RANK_MODEL: ModelKey = 'modelHigh';
const RANK_RETRY_LATEST_MS = 40_000; // elapsed; leaves room under maxDuration

/**
 * One request for the whole analysis step. Streams NDJSON events:
 *   {"type":"identification","name":"..."}  as soon as the plant is known
 *   {"type":"progress","stage":"questions"} opinions in, questions running
 *   {"type":"done", identification, rawDiagnoses, rankedDiagnoses, caseNotes,
 *     questions, usage}
 *   {"type":"error","error":"..."}
 * caseNotes and each question's ifYes/ifNo are hidden from the user: the
 * client hands them to the final diagnosis together with the answers.
 */
export const POST = withApiRoute(
  'ANALYZE',
  { errorMessage: 'Failed to analyze images' },
  async ({ request, tag, signal, data, imageParts }) => {
    const startedAt = Date.now();
    const userComment = data.userComment || '';
    const prompt = createInitialDiagnosisPrompt(userComment);

    // Identification runs concurrently with the diagnosis calls (the
    // diagnosis prompt does not depend on the plant name). If no plant is
    // detected, or enough opinions are in, the still-running diagnosis calls
    // are aborted to save cost.
    const diagnosisAbort = new AbortController();
    signal?.addEventListener?.('abort', () => diagnosisAbort.abort(), {
      once: true,
    });

    const identificationPromise = geminiCall({
      request,
      modelKey: 'modelLow',
      // Species-level identification doesn't need pest-level detail
      parts: [
        { text: PLANT_IDENTIFICATION_PROMPT },
        ...withResolution(
          imageParts,
          PartMediaResolutionLevel.MEDIA_RESOLUTION_MEDIUM
        ),
      ],
      generationConfig: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      },
      signal,
      timeoutMs: 20_000,
      tag: `${tag}[identify]`,
    });

    const opinionConfig = (thinkingLevel: ThinkingLevel) => ({
      thinkingConfig: { thinkingLevel },
      responseMimeType: 'application/json',
      responseSchema: diagnosisOpinionSchema,
    });

    const settledPromise = settleWithQuorum(
      CALL_CONFIGS.map((cfg): Promise<DiagnosisAttempt> =>
        geminiCall({
          request,
          modelKey: cfg.modelKey,
          parts: [{ text: prompt }, ...imageParts],
          generationConfig: opinionConfig(cfg.thinkingLevel),
          signal: diagnosisAbort.signal,
          timeoutMs: cfg.timeoutMs,
          tag: `${tag}[${cfg.variant}]`,
        }).then((r) => ({ ...r, modelKey: cfg.modelKey }))
      ),
      (attempt) => parseOpinion(attempt.text).length > 0,
      OPINION_QUORUM,
      OPINION_GRACE_MS
    );

    const rankAndAsk = (opinions: OpinionItem[][], attempt: number) =>
      geminiCall({
        request,
        modelKey: RANK_MODEL,
        parts: [
          {
            text: createRankAndQuestionsPrompt(
              opinions.map(formatOpinion),
              userComment
            ),
          },
          ...imageParts,
        ],
        generationConfig: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: rankAndQuestionsSchema,
        },
        signal,
        timeoutMs: RANK_TIMEOUT_MS,
        tag: `${tag}[rank+questions${attempt > 1 ? ':retry' : ''}]`,
      });

    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        const send = (event: object) =>
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        try {
          let identificationUsage: { modelKey: ModelKey; usage: object }[] = [];
          let plantName: string;
          try {
            const identification = await identificationPromise;
            plantName = normalizePlantName(identification.text);
            identificationUsage = [
              { modelKey: 'modelLow', usage: identification.usage },
            ];
          } catch (err) {
            if (isAbortError(err) || signal?.aborted) throw err;
            // Identification failing must not sink the diagnosis; a non-empty
            // placeholder keeps the client off the no-plant path.
            logger.warn(
              `${tag} Identification failed: ${(err as Error)?.message}`
            );
            plantName = 'Unknown plant';
          }

          // Early progress signal: the client shows the name immediately
          send({ type: 'identification', name: plantName });

          if (!plantName) {
            logger.debug(`${tag} No plant detected; aborting diagnosis calls`);
            diagnosisAbort.abort();
            send({
              type: 'done',
              identification: { name: '' },
              rawDiagnoses: [],
              rankedDiagnoses: '',
              caseNotes: '',
              questions: [],
              usage: identificationUsage,
            });
            return;
          }

          const settled = await settledPromise;
          // Cancel any straggler the quorum stopped waiting for
          diagnosisAbort.abort();
          if (signal?.aborted) throw new Error('aborted');

          const skipped = settled.filter(
            (r) =>
              r.status === 'rejected' &&
              r.reason instanceof SkippedSlowCallError
          ).length;
          if (skipped > 0) {
            logger.debug(
              `${tag} Proceeding without ${skipped} slow opinion(s)`
            );
          }

          const selection = collectSuccessfulDiagnoses(settled);
          const failures = selection.failures.filter(
            (f) => !f.startsWith('skipped:')
          );
          if (failures.length > 0) {
            logger.warn(`${tag} ${failures.length}/3 calls failed:`, failures);
          }
          let successes = selection.successes;
          let opinions = successes
            .map((s) => parseOpinion(s.text))
            .filter((items) => items.length > 0);

          // Single fallback layer: one retry if every opinion failed
          if (opinions.length === 0) {
            logger.warn(`${tag} All diagnosis calls failed; one retry...`);
            try {
              const retry = await geminiCall({
                request,
                modelKey: 'modelMedium',
                parts: [{ text: prompt }, ...imageParts],
                generationConfig: {
                  ...opinionConfig(ThinkingLevel.LOW),
                  // The cap includes thinking tokens; keep headroom so the
                  // answer isn't cut off after the model has thought
                  maxOutputTokens: 4096,
                },
                signal,
                timeoutMs: 20_000,
                tag: `${tag}[retry]`,
              });
              const items = parseOpinion(retry.text);
              if (items.length > 0) {
                successes = [{ ...retry, modelKey: 'modelMedium' }];
                opinions = [items];
              }
            } catch (err) {
              if (isAbortError(err)) throw err;
              logger.warn(`${tag} Retry failed: ${(err as Error)?.message}`);
            }
          }

          if (opinions.length === 0) {
            send({
              type: 'error',
              error: 'Diagnosis service returned no results. Please try again.',
            });
            return;
          }

          send({ type: 'progress', stage: 'questions' });

          let ranked: RankAndQuestions;
          const rankUsage: { modelKey: ModelKey; usage: object }[] = [];
          try {
            let result;
            try {
              result = await rankAndAsk(opinions, 1);
            } catch (err) {
              const elapsed = Date.now() - startedAt;
              if (
                signal?.aborted ||
                !isRetryableGeminiError(err) ||
                elapsed > RANK_RETRY_LATEST_MS
              ) {
                throw err;
              }
              logger.warn(
                `${tag} Rank+questions failed after ${elapsed}ms, retrying once: ${(err as Error)?.message}`
              );
              result = await rankAndAsk(opinions, 2);
            }
            rankUsage.push({ modelKey: RANK_MODEL, usage: result.usage });
            ranked = parseRankAndQuestions(result.text);
          } catch (err) {
            if (isAbortError(err) || signal?.aborted) throw err;
            // Degrade rather than fail: the results page can run without
            // questions, and a local dedupe is an acceptable ranking
            logger.warn(
              `${tag} Rank+questions failed, using local fallback: ${(err as Error)?.message}`
            );
            ranked = {
              rankedDiagnoses: fallbackRanking(opinions),
              caseSummary: '',
              questions: [],
            };
          }
          logger.debug(
            `${tag} Extracted questions: ${ranked.questions.length}`
          );

          send({
            type: 'done',
            identification: { name: plantName },
            rawDiagnoses: opinions.map(formatOpinion),
            rankedDiagnoses: ranked.rankedDiagnoses,
            caseNotes: buildCaseNotes(ranked.caseSummary, opinions),
            questions: ranked.questions,
            usage: [
              ...identificationUsage,
              ...successes.map((s) => ({
                modelKey: s.modelKey,
                usage: s.usage,
              })),
              ...rankUsage,
            ],
          });
        } catch (error) {
          if (isAbortError(error) || signal?.aborted) {
            logger.warn(`${tag} Stream aborted by client`);
          } else {
            logger.error(`${tag} Stream failed`, error);
            send({ type: 'error', error: 'Failed to analyze images' });
          }
        } finally {
          controller.close();
        }
      },
    });

    return new NextResponse(body, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
);
