import { Pressable, Text, View } from "react-native";

import { cn } from "../lib/cn";

interface QuizOptionProps {
  label: string;
  index: number;
  /** The option the user selected (null before answering). */
  selectedAnswer: number | null;
  correctAnswerIndex: number;
  onPress: (index: number) => void;
}

/**
 * A single answer choice. Once an answer is selected it locks and colours:
 *  - green  → the correct option
 *  - red    → the option the user chose, if it was wrong
 *  - muted  → everything else
 */
export function QuizOption({
  label,
  index,
  selectedAnswer,
  correctAnswerIndex,
  onPress,
}: QuizOptionProps) {
  const answered = selectedAnswer !== null;
  const isCorrect = index === correctAnswerIndex;
  const isChosen = index === selectedAnswer;

  let state: "idle" | "correct" | "wrong" | "muted" = "idle";
  if (answered) {
    if (isCorrect) state = "correct";
    else if (isChosen) state = "wrong";
    else state = "muted";
  }

  const container = {
    idle: "border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800 active:bg-slate-50 dark:active:bg-slate-700",
    correct: "border-success bg-green-50 dark:bg-green-900/30",
    wrong: "border-danger bg-red-50 dark:bg-red-900/30",
    muted: "border-slate-200 bg-slate-50 opacity-60 dark:border-slate-700 dark:bg-slate-800",
  }[state];

  const letter = String.fromCharCode(65 + index); // A, B, C, D

  return (
    <Pressable
      accessibilityRole="button"
      disabled={answered}
      onPress={() => onPress(index)}
      className={cn(
        "mb-3 flex-row items-center rounded-xl border-2 p-4",
        container,
      )}
    >
      <View
        className={cn(
          "mr-3 h-8 w-8 items-center justify-center rounded-full",
          state === "correct" && "bg-success",
          state === "wrong" && "bg-danger",
          (state === "idle" || state === "muted") &&
            "bg-slate-200 dark:bg-slate-700",
        )}
      >
        <Text
          className={cn(
            "text-sm font-bold",
            state === "correct" || state === "wrong"
              ? "text-white"
              : "text-slate-700 dark:text-slate-200",
          )}
        >
          {letter}
        </Text>
      </View>
      <Text className="flex-1 text-base text-slate-900 dark:text-white">
        {label}
      </Text>
    </Pressable>
  );
}
