import { useCallback, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { useAuth } from "../../lib/auth";
import { supabase } from "../../lib/supabase";
import type { ProfileRow } from "../../lib/database.types";

export default function ProfileScreen() {
  const { session, signOut } = useAuth();
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [stats, setStats] = useState({ answered: 0, correct: 0 });
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;

    // Use head-count aggregates so this scales as answer history grows,
    // rather than transferring every progress row just to count them.
    const [
      { data: prof, error: profError },
      { count: answered, error: answeredError },
      { count: correct, error: correctError },
    ] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", session.user.id).maybeSingle(),
      supabase
        .from("progress")
        .select("*", { count: "exact", head: true })
        .eq("user_id", session.user.id),
      supabase
        .from("progress")
        .select("*", { count: "exact", head: true })
        .eq("user_id", session.user.id)
        .eq("is_correct", true),
    ]);

    const err = profError ?? answeredError ?? correctError;
    if (err) {
      // Distinguish a real fetch failure from "new user, no data yet".
      setError(err.message);
      return;
    }

    setError(null);
    setProfile(prof ?? null);
    setStats({ answered: answered ?? 0, correct: correct ?? 0 });
  }, [session]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  const accuracy =
    stats.answered > 0 ? Math.round((stats.correct / stats.answered) * 100) : 0;
  const username = profile?.username || session?.user.email?.split("@")[0] || "Learner";
  const plan = profile?.subscription_status ?? "free";

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-900" edges={["top"]}>
      <ScrollView contentContainerClassName="px-5 py-4">
        <Text className="mb-6 text-3xl font-bold text-slate-900 dark:text-white">
          Profile
        </Text>

        {error ? (
          <View className="mb-6 rounded-xl border border-danger bg-red-50 p-4 dark:bg-red-900/20">
            <Text className="text-sm text-danger">{error}</Text>
          </View>
        ) : null}

        {/* Identity card */}
        <Card className="mb-6 items-center">
          <View className="mb-3 h-20 w-20 items-center justify-center rounded-full bg-primary-600">
            <Text className="text-3xl font-bold text-white">
              {username.charAt(0).toUpperCase()}
            </Text>
          </View>
          <Text className="text-xl font-bold text-slate-900 dark:text-white">
            {username}
          </Text>
          <Text className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {session?.user.email}
          </Text>
          <View className="mt-3 rounded-full bg-primary-100 px-3 py-1 dark:bg-primary-900/40">
            <Text className="text-xs font-semibold uppercase text-primary-700 dark:text-primary-300">
              {plan} plan
            </Text>
          </View>
        </Card>

        {/* Stats */}
        <Text className="mb-3 text-lg font-semibold text-slate-900 dark:text-white">
          Your stats
        </Text>
        <View className="mb-6 flex-row gap-4">
          <StatCard value={String(stats.answered)} label="Answered" />
          <StatCard value={String(stats.correct)} label="Correct" />
          <StatCard value={`${accuracy}%`} label="Accuracy" />
        </View>

        {/* Settings */}
        <Text className="mb-3 text-lg font-semibold text-slate-900 dark:text-white">
          Settings
        </Text>
        <Card className="mb-6">
          <SettingRow icon="notifications-outline" label="Notifications" />
          <View className="my-3 h-px bg-slate-100 dark:bg-slate-700" />
          <SettingRow icon="card-outline" label="Manage subscription" />
          <View className="my-3 h-px bg-slate-100 dark:bg-slate-700" />
          <SettingRow icon="help-circle-outline" label="Help & support" />
        </Card>

        <Button
          title="Sign Out"
          variant="outline"
          loading={signingOut}
          onPress={handleSignOut}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function StatCard({ value, label }: { value: string; label: string }) {
  return (
    <Card className="flex-1 items-center">
      <Text className="text-2xl font-bold text-primary-600 dark:text-primary-400">
        {value}
      </Text>
      <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        {label}
      </Text>
    </Card>
  );
}

function SettingRow({
  icon,
  label,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
}) {
  return (
    <View className="flex-row items-center">
      <Ionicons name={icon} size={22} color="#4F46E5" />
      <Text className="ml-3 flex-1 text-base text-slate-900 dark:text-white">
        {label}
      </Text>
      <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
    </View>
  );
}
