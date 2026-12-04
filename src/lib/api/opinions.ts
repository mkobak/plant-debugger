/**
 * Pure helpers for the independent diagnosis opinions: parse the structured
 * output of each opinion call and format it for the downstream prompts.
 */

export interface OpinionItem {
  name: string;
  evidence: string;
}

const MAX_ITEMS = 3;
const MAX_NAME_CHARS = 80;
const MAX_EVIDENCE_CHARS = 300;

function clip(text: string, max: number): string {
  const t = text.trim().replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/**
 * Parses one opinion call's JSON ({ diagnoses: [{ name, evidence }] }).
 * Falls back to the legacy comma-separated name list for non-JSON text.
 * Returns [] when there is nothing usable.
 */
export function parseOpinion(text: string): OpinionItem[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  let items: OpinionItem[];
  try {
    const data = JSON.parse(trimmed) as { diagnoses?: unknown };
    const list = Array.isArray(data?.diagnoses) ? data.diagnoses : [];
    items = list.map((entry) => {
      const e = (entry ?? {}) as { name?: unknown; evidence?: unknown };
      return {
        name: typeof e.name === 'string' ? e.name : '',
        evidence: typeof e.evidence === 'string' ? e.evidence : '',
      };
    });
  } catch {
    items = trimmed.split(',').map((name) => ({ name, evidence: '' }));
  }
  return items
    .map((i) => ({
      name: clip(i.name, MAX_NAME_CHARS),
      evidence: clip(i.evidence, MAX_EVIDENCE_CHARS),
    }))
    .filter((i) => i.name)
    .slice(0, MAX_ITEMS);
}

/** One expert's opinion on a single line, evidence in parentheses. */
export function formatOpinion(items: OpinionItem[]): string {
  return items
    .map((i) => (i.evidence ? `${i.name} (seen: ${i.evidence})` : i.name))
    .join('; ');
}

/** Unique diagnosis names across opinions, first-seen order, capped at 5.
 *  Local stand-in for the model ranking when that call fails. */
export function fallbackRanking(opinions: OpinionItem[][]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const opinion of opinions) {
    for (const { name } of opinion) {
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
      if (out.length === 5) return out.join(', ');
    }
  }
  return out.join(', ');
}
