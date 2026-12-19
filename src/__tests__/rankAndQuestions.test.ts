/// <reference types="jest" />
import { describe, it, expect } from '@jest/globals';
import {
  parseRankAndQuestions,
  buildCaseNotes,
  MAX_CASE_NOTES_CHARS,
} from '@/lib/api/rankAndQuestions';

describe('parseRankAndQuestions', () => {
  it('extracts ranking, hidden case summary and questions with their meanings', () => {
    const out = parseRankAndQuestions(
      JSON.stringify({
        rankedDiagnoses: 'Root rot, Spider mites',
        caseSummary: 'Mushy stem base favors root rot.',
        questions: [
          {
            question: 'Has the soil stayed wet for days? ',
            ifYes: 'supports Root rot',
            ifNo: 'weakens Root rot',
          },
          { question: '', ifYes: 'x', ifNo: 'y' },
          { question: 'Do you see webbing?', ifYes: 'supports Spider mites' },
        ],
      })
    );
    expect(out.rankedDiagnoses).toBe('Root rot, Spider mites');
    expect(out.caseSummary).toBe('Mushy stem base favors root rot.');
    expect(out.questions).toEqual([
      {
        id: 'q1',
        question: 'Has the soil stayed wet for days?',
        type: 'yes_no',
        required: false,
        ifYes: 'supports Root rot',
        ifNo: 'weakens Root rot',
      },
      {
        id: 'q2',
        question: 'Do you see webbing?',
        type: 'yes_no',
        required: false,
        ifYes: 'supports Spider mites',
      },
    ]);
  });

  it('caps questions at five and tolerates a missing summary', () => {
    const out = parseRankAndQuestions(
      JSON.stringify({
        rankedDiagnoses: 'Root rot',
        questions: Array.from({ length: 7 }, (_, i) => ({
          question: `Q${i}?`,
        })),
      })
    );
    expect(out.questions.map((q) => q.id)).toEqual([
      'q1',
      'q2',
      'q3',
      'q4',
      'q5',
    ]);
    expect(out.caseSummary).toBe('');
  });

  it('throws on empty, malformed, or ranking-less output so callers can fall back', () => {
    expect(() => parseRankAndQuestions('')).toThrow();
    expect(() => parseRankAndQuestions('{not json')).toThrow();
    expect(() =>
      parseRankAndQuestions('{"questions":[{"question":"x"}]}')
    ).toThrow(/rankedDiagnoses/);
  });
});

describe('buildCaseNotes', () => {
  it('combines the summary with each expert observation', () => {
    expect(
      buildCaseNotes('Pests likely.', [
        [{ name: 'Spider mites', evidence: 'webbing under leaves' }],
        [
          { name: 'Thrips', evidence: 'silvery streaks' },
          { name: 'Sun scorch', evidence: '' },
        ],
      ])
    ).toBe(
      [
        'Case summary: Pests likely.',
        'Independent observations:',
        '- Expert 1: Spider mites (seen: webbing under leaves)',
        '- Expert 2: Thrips (seen: silvery streaks); Sun scorch',
      ].join('\n')
    );
  });

  it('omits an empty summary and stays within the size bound', () => {
    expect(buildCaseNotes('', [])).toBe('');
    const huge = buildCaseNotes('x'.repeat(5000), []);
    expect(huge.length).toBe(MAX_CASE_NOTES_CHARS);
  });
});
