import { useCallback, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { useAuth } from "../../lib/auth";
import { fetchCategories } from "../../lib/questions";
import { supabase } from "../../lib/supabase";

interface Stats {
  answered: number;
  correct: number;
}

export default function DashboardScreen() {
  const router = useRouter();
  const { session } = useAuth();
  const [categories, setCategories] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats>({ answered: 0, correct: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    setError(null);
    try {
      const cats = await fetchCategories();
      setCategories(cats);
      setSelected((prev) => prev ?? cats[0] ?? null);

      const { data, error: progressError } = await supabase
        .from("progress")
        .select("is_correct")
        .eq("user_id", session.user.id);

      if (progressError) throw progressError;

      const answered = data?.length ?? 0;
      const correct = (data ?? []).filter((r) => r.is_correct).length;
      setStats({ answered, correct });
    } catch (e) {
      // Surface the failure instead of silently rendering empty stats.
      setError(
        e instanceof Error ? e.message : "Failed to load your dashboard.",
      );
    } finally {
      setLoading(false);
    }
  }, [session]);

  // Refresh whenever the tab regains focus (e.g. after finishing a quiz).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const accuracy =
    stats.answered > 0
      ? Math.round((stats.correct / stats.answered) * 100)
      : 0;

  function startQuiz() {
    if (!selected) return;
    router.push({ pathname: "/(tabs)/practice", params: { category: selected } });
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-900" edges={["top"]}>
      <ScrollView
        contentContainerClassName="px-5 py-4"
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={load} tintColor="#4F46E5" />
        }
      >
        <Text className="text-3xl font-bold text-slate-900 dark:text-white">
          Dashboard
        </Text>
        <Text className="mb-6 mt-1 text-base text-slate-500 dark:text-slate-400">
          Track your progress and start a new quiz.
        </Text>

        {error ? (
          <View className="mb-6 rounded-xl border border-danger bg-red-50 p-4 dark:bg-red-900/20">
            <Text className="text-sm text-danger">{error}</Text>
          </View>
        ) : null}

        {/* Progress stats */}
        <View className="mb-6 flex-row gap-4">
          <Card className="flex-1 items-center">
            <Text className="text-3xl font-bold text-primary-600 dark:text-primary-400">
              {stats.answered}
            </Text>
            <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Answered
            </Text>
          </Card>
          <Card className="flex-1 items-center">
            <Text className="text-3xl font-bold text-success">{accuracy}%</Text>
            <Text className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Accuracy
            </Text>
          </Card>
        </View>

        {/* Generate-with-AI CTA */}
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push("/generate-quiz")}
          className="mb-6 flex-row items-center rounded-2xl bg-primary-600 p-4 active:bg-primary-700"
        >
          <View className="mr-3 h-10 w-10 items-center justify-center rounded-full bg-white/20">
            <Ionicons name="sparkles" size={20} color="#FFFFFF" />
          </View>
          <View className="flex-1">
            <Text className="text-base font-semibold text-white">
              Generate a quiz with AI
            </Text>
            <Text className="text-sm text-primary-100">
              Create questions for any exam topic
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#FFFFFF" />
        </Pressable>

        {/* Category picker */}
        <Text className="mb-3 text-lg font-semibold text-slate-900 dark:text-white">
          Choose an exam
        </Text>

        {categories.length === 0 && !loading ? (
          <Card className="mb-6">
            <Text className="text-slate-600 dark:text-slate-300">
              No exams yet. Tap “Generate a quiz with AI” above to create your
              first question bank, or run the SQL migration to load the sample
              exam.
            </Text>
          </Card>
        ) : (
          <View className="mb-6 gap-3">
            {categories.map((cat) => {
              const active = cat === selected;
              return (
                <Pressable
                  key={cat}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelected(cat)}
                >
                  <Card
                    className={
                      active
                        ? "flex-row items-center justify-between border-primary-600 bg-primary-50 dark:bg-primary-900/30"
                        : "flex-row items-center justify-between"
                    }
                  >
                    <Text className="text-base font-medium text-slate-900 dark:text-white">
                      {cat}
                    </Text>
                    <Ionicons
                      name={active ? "radio-button-on" : "radio-button-off"}
                      size={22}
                      color={active ? "#4F46E5" : "#94A3B8"}
                    />
                  </Card>
                </Pressable>
              );
            })}
          </View>
        )}

        <Button
          title="Start Quiz"
          onPress={startQuiz}
          disabled={!selected}
        />
      </ScrollView>
    </SafeAreaView>
  );
}
