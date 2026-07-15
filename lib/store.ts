import { create } from "zustand";

import type { QuestionRow } from "./database.types";

interface QuizState {
  /** The 10 questions loaded for the current session. */
  questions: QuestionRow[];
  currentQuestionIndex: number;
  /** Index of the option the user tapped for the current question, or null. */
  selectedAnswer: number | null;
  /** Whether the explanation/feedback panel is visible. */
  feedbackVisible: boolean;
  score: number;
  /** True once the user has answered the final question. */
  isFinished: boolean;

  // --- Derived helpers -----------------------------------------------------
  currentQuestion: () => QuestionRow | undefined;
  progress: () => number; // 0..1 for the progress bar

  // --- Actions -------------------------------------------------------------
  loadQuestions: (questions: QuestionRow[]) => void;
  selectAnswer: (index: number) => void;
  nextQuestion: () => void;
  reset: () => void;
}

/**
 * Local quiz state. This is deliberately UI/session state only — persisted
 * progress (per-answer correctness) is written to Supabase separately from the
 * `practice` screen, keeping the store free of network concerns.
 */
export const useQuizStore = create<QuizState>((set, get) => ({
  questions: [],
  currentQuestionIndex: 0,
  selectedAnswer: null,
  feedbackVisible: false,
  score: 0,
  isFinished: false,

  currentQuestion: () => {
    const { questions, currentQuestionIndex } = get();
    return questions[currentQuestionIndex];
  },

  progress: () => {
    const { questions, currentQuestionIndex } = get();
    if (questions.length === 0) return 0;
    return currentQuestionIndex / questions.length;
  },

  loadQuestions: (questions) =>
    set({
      questions,
      currentQuestionIndex: 0,
      selectedAnswer: null,
      feedbackVisible: false,
      score: 0,
      isFinished: false,
    }),

  selectAnswer: (index) => {
    const { selectedAnswer, currentQuestion, score } = get();
    // Ignore taps after the question has already been answered.
    if (selectedAnswer !== null) return;

    const question = currentQuestion();
    const isCorrect = question?.correct_answer_index === index;

    set({
      selectedAnswer: index,
      feedbackVisible: true,
      score: isCorrect ? score + 1 : score,
    });
  },

  nextQuestion: () => {
    const { currentQuestionIndex, questions } = get();
    const isLast = currentQuestionIndex >= questions.length - 1;

    if (isLast) {
      set({ isFinished: true });
      return;
    }

    set({
      currentQuestionIndex: currentQuestionIndex + 1,
      selectedAnswer: null,
      feedbackVisible: false,
    });
  },

  reset: () =>
    set({
      questions: [],
      currentQuestionIndex: 0,
      selectedAnswer: null,
      feedbackVisible: false,
      score: 0,
      isFinished: false,
    }),
}));
