import {
  finalDiagnosisSchema,
  rankAndQuestionsSchema,
  diagnosisOpinionSchema,
} from '@/lib/api/schemas';

// Basic structural tests to ensure schemas don't accidentally lose required fields or descriptions.

describe('Structured Output Schemas', () => {
  test('finalDiagnosisSchema required fields', () => {
    const required = finalDiagnosisSchema.required;
    const expected = [
      'plant',
      'primaryDiagnosis',
      'primaryConfidence',
      'primaryReasoning',
      'primaryTreatmentPlan',
      'primaryPreventionTips',
      'primarySummary',
      'careTips',
    ];
    expect(required).toEqual(expected);
  });

  test('finalDiagnosisSchema descriptions preserved', () => {
    const props: any = finalDiagnosisSchema.properties;
    expect(props.plant.description).toMatch(/Name of the plant/);
    expect(props.primaryReasoning.description).toMatch(/Maximum 2 sentences/);
    expect(props.primaryTreatmentPlan.description).toMatch(/step-by-step/);
    expect(props.careTips.description).toMatch(/care tips/);
  });

  test('rankAndQuestionsSchema required fields and ordering', () => {
    expect(rankAndQuestionsSchema.required).toEqual([
      'rankedDiagnoses',
      'caseSummary',
      'questions',
    ]);
    // Ranking and case summary are generated before the questions
    expect(rankAndQuestionsSchema.propertyOrdering).toEqual([
      'rankedDiagnoses',
      'caseSummary',
      'questions',
    ]);
  });

  test('rankAndQuestionsSchema question items carry their meaning', () => {
    const props: any = rankAndQuestionsSchema.properties;
    expect(props.questions.items.required).toEqual([
      'question',
      'ifYes',
      'ifNo',
    ]);
    expect(props.questions.items.properties.question.description).toMatch(
      /yes\/no question/
    );
    expect(props.rankedDiagnoses.description).toMatch(/most likely first/);
  });

  test('diagnosisOpinionSchema asks for evidence with every diagnosis', () => {
    const items: any = diagnosisOpinionSchema.properties.diagnoses.items;
    expect(items.required).toEqual(['name', 'evidence']);
    expect(diagnosisOpinionSchema.properties.diagnoses.maxItems).toBe('3');
  });
});
