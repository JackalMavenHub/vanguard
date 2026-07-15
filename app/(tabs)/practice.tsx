import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ProgressBar } from "../../components/ProgressBar";
import { QuizOption } from "../../components/QuizOption";
import { useAuth } from "../../lib/auth";
import { fetchRandomQuestions, recordAnswer } from "../../lib/questions";
import { useQuizStore } from "../../lib/store";

export default function PracticeScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const { category } = useLocalSearchParams<{ category?: string }>();

  const {
    questions,
    currentQuestionIndex,
    selectedAnswer,
    feedbackVisible,
    score,
    isFinished,
    currentQuestion,
    progress,
    loadQuestions,
    selectAnswer,
    nextQuestion,
    reset,
  } = useQuizStore();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startQuiz = useCallback(async () => {
    if (!category) return;
    setLoading(true);
    setError(null);
    try {
      const qs = await fetchRandomQuestions(category, 10);
      if (qs.length === 0) {
        setError(
          `No questions found for "${category}". Generate some via the edge function first.`,
        );
      }
      loadQuestions(qs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load questions.");
    } finally {
      setLoading(false);
    }
  }, [category, loadQuestions]);

  // Load a fresh quiz whenever the selected category changes (including the
  // first mount). Tracking the loaded category — rather than gating on
  // `questions.length === 0` — ensures switching to a new category mid-quiz
  // replaces the old questions instead of leaving the previous quiz rendered.
  const loadedCategoryRef = useRef<string | null>(null);
  useEffect(() => {
    if (!category) return;
    if (loadedCategoryRef.current !== category) {
      loadedCategoryRef.current = category;
      startQuiz();
    }
  }, [category, startQuiz]);

  function handleSelect(index: number) {
    const question = currentQuestion();
    if (!question || selectedAnswer !== null) return;

    selectAnswer(index);

    // Persist the answer (best-effort — don't block the UI on failure).
    if (session) {
      const isCorrect = index === question.correct_answer_index;
      recordAnswer(session.user.id, question.id, isCorrect).catch(() => {
        /* swallow: progress tracking is non-critical */
      });
    }
  }

  function handleFinish() {
    reset();
    router.replace("/(tabs)");
  }

  // --- Render states -------------------------------------------------------

  if (!category) {
    return (
      <Centered>
        <Ionicons name="school-outline" size={48} color="#94A3B8" />
        <Text className="mt-4 text-center text-base text-slate-500 dark:text-slate-400">
          Pick an exam on the Home tab to start a quiz.
        </Text>
      </Centered>
    );
  }

  if (loading) {
    return (
      <Centered>
        <ActivityIndicator size="large" color="#4F46E5" />
        <Text className="mt-4 text-slate-500 dark:text-slate-400">
          Loading questions…
        </Text>
      </Centered>
    );
  }

  if (error) {
    return (
      <Centered>
        <Ionicons name="alert-circle-outline" size={48} color="#DC2626" />
        <Text className="mb-6 mt-4 text-center text-base text-slate-600 dark:text-slate-300">
          {error}
        </Text>
        <Button title="Back to Home" variant="outline" onPress={handleFinish} />
      </Centered>
    );
  }

  if (isFinished) {
    const total = questions.length;
    const pct = total > 0 ? Math.round((score / total) * 100) : 0;
    return (
      <Centered>
        <View className="mb-6 h-24 w-24 items-center justify-center rounded-full bg-primary-100 dark:bg-primary-900/40">
          <Text className="text-3xl font-bold text-primary-600 dark:text-primary-400">
            {pct}%
          </Text>
        </View>
        <Text className="text-2xl font-bold text-slate-900 dark:text-white">
          Quiz complete!
        </Text>
        <Text className="mb-8 mt-2 text-base text-slate-500 dark:text-slate-400">
          You scored {score} out of {total}.
        </Text>
        <View className="w-full gap-3">
          <Button title="Try another quiz" onPress={startQuiz} />
          <Button title="Back to Home" variant="outline" onPress={handleFinish} />
        </View>
      </Centered>
    );
  }

  const question = currentQuestion();
  if (!question) {
    return (
      <Centered>
        <Text className="text-slate-500 dark:text-slate-400">No question.</Text>
      </Centered>
    );
  }

  const answered = selectedAnswer !== null;
  const wasCorrect = selectedAnswer === question.correct_answer_index;

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-900" edges={["top"]}>
      <View className="flex-1 px-5 py-4">
        {/* Progress bar + counter */}
        <View className="mb-6">
          <View className="mb-2 flex-row items-center justify-between">
            <Text className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Question {currentQuestionIndex + 1} of {questions.length}
            </Text>
            <Text className="text-sm font-medium text-primary-600 dark:text-primary-400">
              Score {score}
            </Text>
          </View>
          <ProgressBar progress={progress()} />
        </View>

        <ScrollView showsVerticalScrollIndicator={false}>
          {/* Question */}
          <Text className="mb-6 text-xl font-semibold text-slate-900 dark:text-white">
            {question.question_text}
          </Text>

          {/* Options */}
          {question.options.map((opt, i) => (
            <QuizOption
              key={i}
              label={opt}
              index={i}
              selectedAnswer={selectedAnswer}
              correctAnswerIndex={question.correct_answer_index}
              onPress={handleSelect}
            />
          ))}

          {/* Feedback + explanation */}
          {feedbackVisible ? (
            <Card
              className={
                wasCorrect
                  ? "mt-2 border-success bg-green-50 dark:bg-green-900/20"
                  : "mt-2 border-danger bg-red-50 dark:bg-red-900/20"
              }
            >
              <View className="mb-2 flex-row items-center">
                <Ionicons
                  name={wasCorrect ? "checkmark-circle" : "close-circle"}
                  size={22}
                  color={wasCorrect ? "#16A34A" : "#DC2626"}
                />
                <Text
                  className={
                    wasCorrect
                      ? "ml-2 text-base font-bold text-success"
                      : "ml-2 text-base font-bold text-danger"
                  }
                >
                  {wasCorrect ? "Correct!" : "Not quite."}
                </Text>
              </View>
              <Text className="text-base leading-6 text-slate-700 dark:text-slate-200">
                {question.explanation}
              </Text>
            </Card>
          ) : null}
        </ScrollView>

        {/* Next button appears only after answering */}
        {answered ? (
          <Button
            title={
              currentQuestionIndex >= questions.length - 1
                ? "See Results"
                : "Next Question"
            }
            onPress={nextQuestion}
            className="mt-4"
          />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

/** Small helper wrapper for centered full-screen states. */
function Centered({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-900">
      <View className="flex-1 items-center justify-center px-8">{children}</View>
    </SafeAreaView>
  );
}
