'use client';

import {
  createContext,
  useContext,
  useState,
  ReactNode,
  useEffect,
  useRef,
} from 'react';
import { typingSession } from '@/lib/typingSession';
import {
  PlantImage,
  PlantIdentification,
  DiagnosticQuestion,
  DiagnosticAnswer,
  DiagnosisResult,
} from '@/types';
import { costTracker } from '@/lib/costTracker';
import {
  saveDiagnosisState,
  loadDiagnosisState,
  clearDiagnosisState,
} from '@/lib/persistence';
import { imagesSignature } from '@/utils';

interface DiagnosisContextType {
  images: PlantImage[];
  setImages: (images: PlantImage[]) => void;
  addImage: (image: PlantImage) => void;
  removeImage: (imageId: string) => void;
  clearImages: () => void;

  // Plant identification state
  plantIdentification: PlantIdentification | null;
  setPlantIdentification: (identification: PlantIdentification | null) => void;
  updatePlantName: (name: string) => void;

  // Diagnostic questions and answers
  questions: DiagnosticQuestion[];
  setQuestions: (questions: DiagnosticQuestion[]) => void;
  answers: DiagnosticAnswer[];
  setAnswers: (answers: DiagnosticAnswer[]) => void;
  addAnswer: (answer: DiagnosticAnswer) => void;
  removeAnswer: (questionId: string) => void;
  additionalComments: string;
  setAdditionalComments: (comments: string) => void;
  // Persisted message for 'no plant detected' case
  noPlantMessage: string;
  setNoPlantMessage: (msg: string) => void;

  // Diagnosis result and related state
  diagnosisResult: DiagnosisResult | null;
  setDiagnosisResult: (result: DiagnosisResult | null) => void;
  rawInitialDiagnoses?: string[];
  setRawInitialDiagnoses: (d: string[] | undefined) => void;
  rankedDiagnoses?: string;
  setRankedDiagnoses: (r: string | undefined) => void;
  // Hidden analysis notes handed to the final diagnosis
  caseNotes: string;
  setCaseNotes: (notes: string) => void;
  lastDiagnosisSignature: string | null;
  setLastDiagnosisSignature: (sig: string | null) => void;
  lastQAImagesSignature: string | null;
  setLastQAImagesSignature: (sig: string | null) => void;
  // Guard to prevent duplicate runs per images signature (e.g., React StrictMode)
  qaProcessingSignature: string | null;
  setQaProcessingSignature: (sig: string | null) => void;

  // True once the initial IndexedDB restore attempt has finished
  hydrated: boolean;

  // Loading flags for async operations
  isIdentifying: boolean;
  setIsIdentifying: (loading: boolean) => void;
  isGeneratingQuestions: boolean;
  setIsGeneratingQuestions: (loading: boolean) => void;
  isDiagnosing: boolean;
  setIsDiagnosing: (loading: boolean) => void;

  // Reset all diagnosis state
  resetAll: () => void;
}

const DiagnosisContext = createContext<DiagnosisContextType | undefined>(
  undefined
);

interface DiagnosisProviderProps {
  children: ReactNode;
}

export function DiagnosisProvider({ children }: DiagnosisProviderProps) {
  const [images, setImages] = useState<PlantImage[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const hasLoadedRef = useRef(false);
  // Set when hydration failed: saving would overwrite the (possibly intact)
  // persisted session with our empty in-memory state
  const persistDisabledRef = useRef(false);
  const saveTimeoutRef = useRef(null as number | null);
  // Only domain data is stored here; UI/step flags are local to components

  // Plant identification state
  const [plantIdentification, setPlantIdentification] =
    useState<PlantIdentification | null>(null);

  // Diagnostic questions and answers
  const [questions, setQuestions] = useState<DiagnosticQuestion[]>([]);
  const [answers, setAnswers] = useState<DiagnosticAnswer[]>([]);
  const [additionalComments, setAdditionalComments] = useState<string>('');
  const [noPlantMessage, setNoPlantMessage] = useState<string>('');

  // Diagnosis result and related state
  const [diagnosisResult, setDiagnosisResult] =
    useState<DiagnosisResult | null>(null);
  const [rawInitialDiagnoses, setRawInitialDiagnoses] = useState<
    string[] | undefined
  >(undefined);
  const [rankedDiagnoses, setRankedDiagnoses] = useState<string | undefined>(
    undefined
  );
  const [caseNotes, setCaseNotes] = useState<string>('');
  const [lastDiagnosisSignature, setLastDiagnosisSignature] = useState<
    string | null
  >(null);
  const [lastQAImagesSignature, setLastQAImagesSignature] = useState<
    string | null
  >(null);
  const [qaProcessingSignature, setQaProcessingSignature] = useState<
    string | null
  >(null);

  // Loading flags for async operations
  const [isIdentifying, setIsIdentifying] = useState(false);
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false);
  const [isDiagnosing, setIsDiagnosing] = useState(false);

  const setImagesWithLogging = (newImages: PlantImage[]) => {
    setImages((prev) => {
      const prevSig = imagesSignature(prev);
      const newSig = imagesSignature(newImages);
      if (prevSig !== newSig) {
        // If images change, clear dependent state so flows rerun
        setPlantIdentification(null);
        setQuestions([]);
        setAnswers([]);
        setAdditionalComments('');
        setNoPlantMessage('');
        setDiagnosisResult(null);
        setRawInitialDiagnoses(undefined);
        setRankedDiagnoses(undefined);
        setCaseNotes('');
        setLastDiagnosisSignature(null);
        setLastQAImagesSignature(null);
        setQaProcessingSignature(null);
      }
      return newImages;
    });
  };

  const addImage = (image: PlantImage) => {
    setImages((prev) => [...prev, image]);
  };

  const removeImage = (imageId: string) => {
    setImages((prev) => prev.filter((img) => img.id !== imageId));
  };

  const clearImages = () => {
    setImages([]);
  };

  const addAnswer = (answer: DiagnosticAnswer) => {
    setAnswers((prev) => {
      const existingIndex = prev.findIndex(
        (a) => a.questionId === answer.questionId
      );
      if (existingIndex >= 0) {
        const newAnswers = [...prev];
        newAnswers[existingIndex] = answer;
        return newAnswers;
      }
      return [...prev, answer];
    });
    // Invalidate diagnosis if answers change
    if (diagnosisResult) setDiagnosisResult(null);
    if (lastDiagnosisSignature) setLastDiagnosisSignature(null);
  };

  const removeAnswer = (questionId: string) => {
    setAnswers((prev) => prev.filter((a) => a.questionId !== questionId));
    if (diagnosisResult) setDiagnosisResult(null);
    if (lastDiagnosisSignature) setLastDiagnosisSignature(null);
  };

  const updatePlantName = (name: string) => {
    setPlantIdentification((prev) => {
      if (!prev) return null;
      return { ...prev, name };
    });
  };

  // Editing the comment invalidates a finished diagnosis. This lives in the
  // setter (user edits only), not in an effect on additionalComments: an
  // effect also fired when a saved session was restored, wiping the restored
  // diagnosis whenever the session had a comment.
  const updateAdditionalComments = (comments: string) => {
    setAdditionalComments(comments);
    if (
      comments !== additionalComments &&
      (diagnosisResult || lastDiagnosisSignature)
    ) {
      setDiagnosisResult(null);
      setRawInitialDiagnoses(undefined);
      setRankedDiagnoses(undefined);
      setCaseNotes('');
      setLastDiagnosisSignature(null);
    }
  };

  const resetAll = () => {
    setImages([]);
    setPlantIdentification(null);
    setQuestions([]);
    setAnswers([]);
    setAdditionalComments('');
    setNoPlantMessage('');
    setDiagnosisResult(null);
    setRawInitialDiagnoses(undefined);
    setRankedDiagnoses(undefined);
    setCaseNotes('');
    setLastDiagnosisSignature(null);
    setLastQAImagesSignature(null);
    setQaProcessingSignature(null);
    setIsIdentifying(false);
    setIsGeneratingQuestions(false);
    setIsDiagnosing(false);
    // Reset typing animation memory
    typingSession.reset();
    // Reset the cost tracker for a fresh run
    costTracker.reset();
    // Inform server to reset server-side cost totals (dev-only endpoint)
    if (process.env.NODE_ENV !== 'production') {
      try {
        fetch('/api/reset-costs', { method: 'POST' }).catch(() => {});
      } catch {}
    }
    // Clear persisted state
    clearDiagnosisState();
  };

  // Initial load from persistence (client-side only)
  useEffect(() => {
    if (hasLoadedRef.current) return;
    let cancelled = false;
    (async () => {
      try {
        const loaded = await loadDiagnosisState();
        if (!cancelled && loaded) {
          setImages(loaded.images || []);
          setPlantIdentification(loaded.plantIdentification || null);
          setQuestions(loaded.questions || []);
          setAnswers(loaded.answers || []);
          setAdditionalComments(loaded.additionalComments || '');
          setNoPlantMessage(loaded.noPlantMessage || '');
          setDiagnosisResult(loaded.diagnosisResult || null);
          setRawInitialDiagnoses(undefined); // not persisted
          setRankedDiagnoses(loaded.rankedDiagnoses || undefined);
          setCaseNotes(loaded.caseNotes || '');
          setLastDiagnosisSignature(loaded.lastDiagnosisSignature || null);
          setLastQAImagesSignature(loaded.lastQAImagesSignature || null);
        }
      } catch {
        // Failed restore: keep the persisted session intact rather than
        // letting the debounced save overwrite it with empty state
        persistDisabledRef.current = true;
      } finally {
        if (!cancelled) {
          hasLoadedRef.current = true;
          setHydrated(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist state (throttled) when relevant parts change
  useEffect(() => {
    if (!hasLoadedRef.current || persistDisabledRef.current) return; // avoid saving empty before/after failed load
    if (saveTimeoutRef.current) window.clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = window.setTimeout(() => {
      saveDiagnosisState({
        images,
        plantIdentification,
        questions,
        answers,
        additionalComments,
        noPlantMessage,
        diagnosisResult,
        rankedDiagnoses: rankedDiagnoses ?? null,
        caseNotes,
        lastDiagnosisSignature,
        lastQAImagesSignature,
      });
    }, 300); // debounce writes
    return () => {
      if (saveTimeoutRef.current) window.clearTimeout(saveTimeoutRef.current);
    };
  }, [
    images,
    plantIdentification,
    questions,
    answers,
    additionalComments,
    noPlantMessage,
    diagnosisResult,
    rankedDiagnoses,
    caseNotes,
    lastDiagnosisSignature,
    lastQAImagesSignature,
  ]);

  const value = {
    images,
    setImages: setImagesWithLogging,
    addImage,
    removeImage,
    clearImages,
    plantIdentification,
    setPlantIdentification,
    updatePlantName,
    questions,
    setQuestions,
    answers,
    setAnswers,
    addAnswer,
    removeAnswer,
    additionalComments,
    setAdditionalComments: updateAdditionalComments,
    noPlantMessage,
    setNoPlantMessage,
    diagnosisResult,
    setDiagnosisResult,
    rawInitialDiagnoses,
    setRawInitialDiagnoses,
    rankedDiagnoses,
    setRankedDiagnoses,
    caseNotes,
    setCaseNotes,
    lastDiagnosisSignature,
    setLastDiagnosisSignature,
    lastQAImagesSignature,
    setLastQAImagesSignature,
    qaProcessingSignature,
    setQaProcessingSignature,
    hydrated,
    isIdentifying,
    setIsIdentifying,
    isGeneratingQuestions,
    setIsGeneratingQuestions,
    isDiagnosing,
    setIsDiagnosing,
    resetAll,
  };

  return (
    <DiagnosisContext.Provider value={value}>
      {children}
    </DiagnosisContext.Provider>
  );
}

export function useDiagnosis() {
  const context = useContext(DiagnosisContext);
  if (context === undefined) {
    throw new Error('useDiagnosis must be used within a DiagnosisProvider');
  }
  return context;
}
