import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Input } from "../components/Input";
import { SegmentedControl } from "../components/SegmentedControl";
import { generateQuiz } from "../lib/questions";
import type { Difficulty } from "../lib/database.types";

const DIFFICULTIES = [
  { label: "Easy", value: "easy" },
  { label: "Medium", value: "medium" },
  { label: "Hard", value: "hard" },
] as const satisfies readonly { label: string; value: Difficulty }[];

const COUNTS = [
  { label: "5", value: "5" },
  { label: "10", value: "10" },
  { label: "15", value: "15" },
] as const;

const SUGGESTIONS = ["Drone Pilot", "HAM Radio", "Sommelier", "Notary Public"];

export default function GenerateQuizModal() {
  const router = useRouter();
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [count, setCount] = useState<"5" | "10" | "15">("10");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGenerate() {
    const trimmed = topic.trim();
    if (!trimmed) {
      setError("Enter a topic to generate questions for.");
      return;
    }

    setError(null);
    setLoading(true);
    try {
      const { inserted } = await generateQuiz(
        trimmed,
        Number(count),
        difficulty,
      );

      if (inserted === 0) {
        setError("No questions were generated. Try a different topic.");
        return;
      }

      // Drop the user straight into a quiz for the freshly-generated topic.
      // replace() dismisses this modal as it navigates.
      router.replace({
        pathname: "/(tabs)/practice",
        params: { category: trimmed },
      });
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Something went wrong generating your quiz.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-white dark:bg-slate-900">
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        {/* Header with close button */}
        <View className="flex-row items-center justify-between px-5 pb-2 pt-2">
          <Text className="text-2xl font-bold text-slate-900 dark:text-white">
            Generate a Quiz
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() => router.back()}
            className="h-9 w-9 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800"
          >
            <Ionicons name="close" size={20} color="#94A3B8" />
          </Pressable>
        </View>

        <ScrollView
          contentContainerClassName="px-5 py-4"
          keyboardShouldPersistTaps="handled"
        >
          <View className="mb-6 flex-row items-start">
            <Ionicons name="sparkles" size={20} color="#4F46E5" />
            <Text className="ml-2 flex-1 text-base text-slate-500 dark:text-slate-400">
              Claude will write fresh multiple-choice questions for any niche
              exam topic and add them to your practice bank.
            </Text>
          </View>

          <View className="gap-5">
            <View>
              <Input
                label="Exam topic"
                placeholder="e.g. Wildland Firefighter"
                value={topic}
                onChangeText={setTopic}
                autoFocus
                maxLength={100}
                returnKeyType="done"
                onSubmitEditing={handleGenerate}
              />
              {/* Quick-pick suggestions */}
              <View className="mt-3 flex-row flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <Pressable
                    key={s}
                    accessibilityRole="button"
                    onPress={() => setTopic(s)}
                    className="rounded-full border border-slate-300 px-3 py-1.5 active:bg-slate-100 dark:border-slate-600 dark:active:bg-slate-800"
                  >
                    <Text className="text-sm text-slate-600 dark:text-slate-300">
                      {s}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <View>
              <Text className="mb-1.5 text-sm font-medium text-slate-700 dark:text-slate-300">
                Difficulty
              </Text>
              <SegmentedControl
                options={DIFFICULTIES}
                value={difficulty}
                onChange={setDifficulty}
              />
            </View>

            <View>
              <Text className="mb-1.5 text-sm font-medium text-slate-700 dark:text-slate-300">
                Number of questions
              </Text>
              <SegmentedControl
                options={COUNTS}
                value={count}
                onChange={setCount}
              />
            </View>

            {error ? (
              <Card className="border-danger bg-red-50 dark:bg-red-900/20">
                <Text className="text-sm text-danger">{error}</Text>
              </Card>
            ) : null}

            <Button
              title={loading ? "Generating…" : "Generate Quiz"}
              onPress={handleGenerate}
              loading={loading}
              disabled={!topic.trim()}
              className="mt-1"
            />

            <Text className="text-center text-xs text-slate-400 dark:text-slate-500">
              Generation is limited per day to keep things fair.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
