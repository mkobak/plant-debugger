/// <reference types="jest" />
import { describe, it, expect } from '@jest/globals';
import {
  parseOpinion,
  formatOpinion,
  fallbackRanking,
} from '@/lib/api/opinions';

describe('parseOpinion', () => {
  it('parses the structured opinion and drops nameless entries', () => {
    expect(
      parseOpinion(
        JSON.stringify({
          diagnoses: [
            {
              name: ' Spider mites ',
              evidence: 'fine   webbing\nunder leaves',
            },
            { name: '', evidence: 'orphan evidence' },
            { name: 'Thrips' },
          ],
        })
      )
    ).toEqual([
      { name: 'Spider mites', evidence: 'fine webbing under leaves' },
      { name: 'Thrips', evidence: '' },
    ]);
  });

  it('caps at three diagnoses and bounds text length', () => {
    const items = parseOpinion(
      JSON.stringify({
        diagnoses: Array.from({ length: 5 }, (_, i) => ({
          name: `D${i}`,
          evidence: 'e'.repeat(1000),
        })),
      })
    );
    expect(items).toHaveLength(3);
    expect(items[0].evidence.length).toBeLessThanOrEqual(300);
  });

  it('falls back to a comma list for non-JSON text, and [] for nothing', () => {
    expect(parseOpinion('Root rot, Spider mites')).toEqual([
      { name: 'Root rot', evidence: '' },
      { name: 'Spider mites', evidence: '' },
    ]);
    expect(parseOpinion('')).toEqual([]);
    expect(parseOpinion('{"diagnoses":[]}')).toEqual([]);
  });
});

describe('formatOpinion', () => {
  it('puts evidence in parentheses when present', () => {
    expect(
      formatOpinion([
        { name: 'Root rot', evidence: 'mushy stem base' },
        { name: 'Overwatering', evidence: '' },
      ])
    ).toBe('Root rot (seen: mushy stem base); Overwatering');
  });
});

describe('fallbackRanking', () => {
  it('dedupes case-insensitively in first-seen order and caps at 5', () => {
    const op = (...names: string[]) =>
      names.map((name) => ({ name, evidence: '' }));
    expect(
      fallbackRanking([
        op('Root rot', 'Spider mites'),
        op('spider mites', 'Overwatering'),
        op('Sun scorch', 'Aphids', 'Thrips', 'Mealybugs'),
      ])
    ).toBe('Root rot, Spider mites, Overwatering, Sun scorch, Aphids');
    expect(fallbackRanking([])).toBe('');
  });
});
