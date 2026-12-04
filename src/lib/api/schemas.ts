// JSON Schemas for Gemini structured output (JSON mode)
// These schemas enforce consistent structured responses without relying on function calling.

export const finalDiagnosisSchema = {
  type: 'object',
  properties: {
    plant: {
      type: 'string',
      description:
        "Name of the plant in the pictures. In general, use the format 'common name (scientific name)'. For plants where an average person somewhat familiar with plants would know the scientific name, use just the scientific name. E.g., for Monstera Deliciosa, reply 'Monstera Deliciosa' and not 'Swiss Cheese Plant (Monstera Deliciosa)'. If the user provided the name of the plant, verify it is correct. If it's not, provide the name of the plant that you identify from the pictures. Only provide the name of the plant and nothing else.",
    },
    primaryDiagnosis: {
      type: 'string',
      description:
        'Most likely (primary) diagnosis based on the pictures and context.',
    },
    primaryConfidence: {
      type: 'string',
      enum: ['High', 'Medium', 'Low'],
      description:
        'Confidence level in the primary diagnosis. Rate your confidence realistically given the available information.',
    },
    primaryReasoning: {
      type: 'string',
      description:
        'Brief explanation of how the primary diagnosis was reached, referencing visual evidence and user context, in Markdown. Maximum 2 sentences.',
    },
    primaryTreatmentPlan: {
      type: 'string',
      description:
        "Brief step-by-step guide for the user to resolve the issue in case of the primary diagnosis, in Markdown. STRICT FORMAT: 2-3 bullet points, each on its own line starting with '- '.",
    },
    primaryPreventionTips: {
      type: 'string',
      description:
        "Brief actionable advice to prevent recurrence in case of the primary diagnosis, in Markdown. STRICT FORMAT: 2-3 bullet points, each on its own line starting with '- '.",
    },
    primarySummary: {
      type: 'string',
      description:
        "Summary of the reasoning, treatment plan, and prevention tips for the primary diagnosis, in Markdown. STRICT FORMAT: 3-4 bullet points only, each on a new line starting with '- '. Bold and short leading label (e.g., '- **Cause:** ...'). Include programming humor in the text, not as a separate bullet.",
    },
    secondaryDiagnosis: {
      type: 'string',
      nullable: true,
      description:
        'Secondary diagnosis in case there is another likely possibility of what the issue with the plant could be, other than the primary diagnosis.',
    },
    secondaryConfidence: {
      type: 'string',
      nullable: true,
      enum: ['High', 'Medium', 'Low'],
      description:
        'Confidence level in the secondary diagnosis. Rate your confidence realistically given the available information.',
    },
    secondaryReasoning: {
      type: 'string',
      nullable: true,
      description:
        'Brief explanation of how the secondary diagnosis was reached, referencing visual evidence and user context, in Markdown. Maximum 2 sentences.',
    },
    secondaryTreatmentPlan: {
      type: 'string',
      nullable: true,
      description:
        "Brief step-by-step guide for the user to resolve the issue in case of the secondary diagnosis, in Markdown. STRICT FORMAT: 2-3 bullet points, each on its own line starting with '- '.",
    },
    secondaryPreventionTips: {
      type: 'string',
      nullable: true,
      description:
        "Brief actionable advice to prevent recurrence in case of the secondary diagnosis, in Markdown. STRICT FORMAT: 2-3 bullet points, each on its own line starting with '- '.",
    },
    secondarySummary: {
      type: 'string',
      nullable: true,
      description:
        "Summary of the reasoning, treatment plan, and prevention tips for the secondary diagnosis, in Markdown. STRICT FORMAT: 3-4 bullet points only, each on a new line starting with '- '. Bold and short leading label (e.g., '- **Cause:** ...'). Include programming humor in the text, not as a separate bullet.",
    },
    careTips: {
      type: 'string',
      description:
        "Provide general care tips and best practices specific for the user's plant and the plant's situation as seen on the pictures (light, soil, watering, humidity, fertilizer, temperature, pruning/repotting) in Markdown. STRICT FORMAT: 5-8 bullet points ONLY, each on its own line starting with '- '. Start each bullet with a bolded category label like '- **Light:**'. Include programming humor.",
    },
  },
  required: [
    'plant',
    'primaryDiagnosis',
    'primaryConfidence',
    'primaryReasoning',
    'primaryTreatmentPlan',
    'primaryPreventionTips',
    'primarySummary',
    'careTips',
  ],
  // Generation order for streaming: fields arrive in the order the UI
  // reveals them (visible summaries before collapsed detail sections)
  propertyOrdering: [
    'plant',
    'primaryDiagnosis',
    'primaryConfidence',
    'primarySummary',
    'primaryReasoning',
    'primaryTreatmentPlan',
    'primaryPreventionTips',
    'secondaryDiagnosis',
    'secondaryConfidence',
    'secondarySummary',
    'secondaryReasoning',
    'secondaryTreatmentPlan',
    'secondaryPreventionTips',
    'careTips',
  ],
} as const;

// One independent diagnosis opinion: names plus the visual evidence behind
// each, so later steps receive observations rather than bare labels.
export const diagnosisOpinionSchema = {
  type: 'object',
  properties: {
    diagnoses: {
      type: 'array',
      minItems: '1',
      maxItems: '3',
      description: 'Up to three distinct diagnoses, most likely first.',
      items: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description:
              'Concise canonical condition name, e.g. "Spider mites", "Root rot", "Sun scorch", "Nitrogen deficiency". Use exactly "No bugs identified" if the plant looks healthy.',
          },
          evidence: {
            type: 'string',
            description:
              'At most 15 words: the specific visual signs in the photos that support this diagnosis (what it looks like and where on the plant).',
          },
        },
        required: ['name', 'evidence'],
        propertyOrdering: ['name', 'evidence'],
      },
    },
  },
  required: ['diagnoses'],
} as const;

// Consensus ranking + clarifying questions in a single structured call.
// rankedDiagnoses and caseSummary are generated first so the questions build
// on them. caseSummary and each question's ifYes/ifNo are never shown to the
// user: they are handed to the final diagnosis together with the answers, so
// the reasoning behind each question isn't lost between the two steps.
export const rankAndQuestionsSchema = {
  type: 'object',
  properties: {
    rankedDiagnoses: {
      type: 'string',
      description:
        'Comma-separated ranked list (most likely first) of at most 5 distinct diagnoses, similar conditions merged and duplicates removed. Example: "Root rot, Spider mites, Nitrogen deficiency".',
    },
    caseSummary: {
      type: 'string',
      description:
        'At most 50 words, for the specialist who makes the final diagnosis: the leading hypotheses, the decisive visual evidence, and what remains uncertain. Terse notes, not prose.',
    },
    questions: {
      type: 'array',
      minItems: '2',
      maxItems: '5',
      description:
        'Two to five yes/no questions that best tell the leading hypotheses apart.',
      items: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description:
              'Short yes/no question an average plant owner can answer.',
          },
          ifYes: {
            type: 'string',
            description:
              'At most 8 words: which diagnosis a Yes answer supports or rules out, e.g. "supports Root rot over Underwatering".',
          },
          ifNo: {
            type: 'string',
            description:
              'At most 8 words: which diagnosis a No answer supports or rules out.',
          },
        },
        required: ['question', 'ifYes', 'ifNo'],
        propertyOrdering: ['question', 'ifYes', 'ifNo'],
      },
    },
  },
  required: ['rankedDiagnoses', 'caseSummary', 'questions'],
  propertyOrdering: ['rankedDiagnoses', 'caseSummary', 'questions'],
} as const;

export type FinalDiagnosisSchema = typeof finalDiagnosisSchema;
export type RankAndQuestionsSchema = typeof rankAndQuestionsSchema;
export type DiagnosisOpinionSchema = typeof diagnosisOpinionSchema;
