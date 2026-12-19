import { NextResponse } from 'next/server';
import { withApiRoute } from '@/lib/api/withApiRoute';
import { geminiCallStream, isAbortError } from '@/lib/api/geminiCall';
import { finalDiagnosisSchema } from '@/lib/api/schemas';
import { createFinalDiagnosisPrompt } from '@/lib/api/prompts';
import {
  recordUsageForRequest,
  printAndResetForRequest,
  type UsageMetadata,
} from '@/lib/api/costServer';
import { mapFinalDiagnosis } from '@/lib/api/finalDiagnosisMapping';
import { ThinkingLevel } from '@google/genai';
import { logger } from '@/lib/logger';

export const maxDuration = 60;

/**
 * Streams the final diagnosis as NDJSON events:
 *   {"type":"chunk","text":"..."}   raw JSON-mode output as it generates
 *   {"type":"done","diagnosisResult":{...},"usage":{...}}
 *   {"type":"error","error":"..."}
 * The client progressively reveals completed fields from the chunks; the
 * authoritative parsed result arrives in the final "done" event.
 */
export const POST = withApiRoute(
  'FINAL-DIAGNOSIS',
  { errorMessage: 'Failed to generate final diagnosis' },
  async ({ request, tag, signal, data, imageParts }) => {
    const prompt = createFinalDiagnosisPrompt(
      data.questionsAndAnswers || '',
      data.userComment || '',
      data.rankedDiagnoses || '',
      data.caseNotes || ''
    );

    // modelHigh (Helium): Dec 19 tests vs 3.8 Flash on the same inputs gave
    // steadier timing (first text 3.3-3.6s, done 6.7-7.1s vs 2.2-8.1s and
    // 7.4-14s) and better use of the answers (3.8 Flash once returned a
    // diagnosis the Q&A had ruled out), at ~$0.015 vs ~$0.004 per report.
    const stream = await geminiCallStream({
      modelKey: 'modelHigh',
      parts: [{ text: prompt }, ...imageParts],
      // Sampling params are left at model defaults per Gemini 3 guidance
      // (lowering temperature can degrade output). Thinking is bounded to LOW
      // because the reasoning already happened upstream, which also gets the
      // first streamed field out soonest. maxOutputTokens INCLUDES thinking
      // tokens (hard cutoff -> finishReason=MAX_TOKENS, truncated JSON), so
      // the cap leaves generous headroom over the ~1.5K-token report.
      generationConfig: {
        maxOutputTokens: 8192,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: finalDiagnosisSchema,
      },
      signal,
      timeoutMs: 45_000,
      tag,
    });

    const encoder = new TextEncoder();
    const body = new ReadableStream({
      async start(controller) {
        const send = (event: object) =>
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        try {
          let fullText = '';
          let usage: UsageMetadata = {};
          let finishReason: string | undefined;
          for await (const chunk of stream) {
            const text = chunk.text ?? '';
            if (text) {
              fullText += text;
              send({ type: 'chunk', text });
            }
            if (chunk.usageMetadata) usage = chunk.usageMetadata;
            const reason = chunk.candidates?.[0]?.finishReason;
            if (reason) finishReason = reason as string;
          }

          recordUsageForRequest(request, 'modelHigh', usage);
          logger.debug(
            `${tag} Stream complete | finish=${finishReason} len=${fullText.length}`
          );
          if (finishReason && finishReason !== 'STOP') {
            throw new Error(`Stream ended with finishReason=${finishReason}`);
          }
          if (!fullText.trim()) throw new Error('Empty JSON response text');
          const diagnosisResult = mapFinalDiagnosis(JSON.parse(fullText));

          // Print a server-side cost summary in the terminal
          printAndResetForRequest(request, 'Plant Debugger');

          send({
            type: 'done',
            diagnosisResult,
            usage: { modelKey: 'modelHigh', usage },
          });
        } catch (error) {
          if (isAbortError(error) || signal?.aborted) {
            logger.warn(`${tag} Stream aborted by client`);
          } else {
            logger.error(`${tag} Stream failed`, error);
            send({
              type: 'error',
              error: 'Failed to generate final diagnosis',
            });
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
