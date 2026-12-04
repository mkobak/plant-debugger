/**
 * Pure helpers for the combined "rank consensus diagnoses + ask clarifying
 * questions" step, extracted for unit testing.
 */

import type { DiagnosticQuestion } from '@/types';
import { formatOpinion, type OpinionItem } from './opinions';

export interface RankAndQuestions {
  rankedDiagnoses: string;
  /** Hidden briefing for the final diagnosis (never shown to the user). */
  caseSummary: string;
  questions: DiagnosticQuestion[];
}

const MAX_QUESTIONS = 5;
/** Must stay within TEXT_LIMITS.caseNotes (validation.ts). */
export const MAX_CASE_NOTES_CHARS = 3000;

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Parses the JSON-mode output of the rank+questions call. Throws on
 *  malformed JSON or a missing ranking so the caller can fall back. */
export function parseRankAndQuestions(text: string): RankAndQuestions {
  if (!text.trim()) throw new Error('Empty JSON response');
  const data = JSON.parse(text) as Record<string, unknown>;
  const ranked = str(data.rankedDiagnoses);
  if (!ranked) throw new Error('Missing rankedDiagnoses');

  const rawQuestions = Array.isArray(data.questions) ? data.questions : [];
  const questions: DiagnosticQuestion[] = [];
  for (const entry of rawQuestions) {
    const q = (entry ?? {}) as Record<string, unknown>;
    const question = str(q.question);
    if (!question) continue;
    questions.push({
      id: `q${questions.length + 1}`,
      question,
      type: 'yes_no',
      required: false,
      ...(str(q.ifYes) && { ifYes: str(q.ifYes) }),
      ...(str(q.ifNo) && { ifNo: str(q.ifNo) }),
    });
    if (questions.length === MAX_QUESTIONS) break;
  }
  return {
    rankedDiagnoses: ranked,
    caseSummary: str(data.caseSummary),
    questions,
  };
}

/**
 * Hidden notes the client carries from the analysis step to the final
 * diagnosis: the case summary plus each expert's observations. Bounded so
 * it always passes the server-side text limit on the way back.
 */
export function buildCaseNotes(
  caseSummary: string,
  opinions: OpinionItem[][]
): string {
  const lines: string[] = [];
  if (caseSummary) lines.push(`Case summary: ${caseSummary}`);
  if (opinions.length > 0) {
    lines.push('Independent observations:');
    opinions.forEach((items, i) =>
      lines.push(`- Expert ${i + 1}: ${formatOpinion(items)}`)
    );
  }
  const notes = lines.join('\n');
  return notes.length > MAX_CASE_NOTES_CHARS
    ? `${notes.slice(0, MAX_CASE_NOTES_CHARS - 1)}…`
    : notes;
}
