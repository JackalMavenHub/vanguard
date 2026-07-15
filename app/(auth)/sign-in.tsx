import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { Link } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { useAuth } from "../../lib/auth";

export default function SignInScreen() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSignIn() {
    setError(null);
    setLoading(true);
    try {
      await signIn(email.trim(), password);
      // On success the root AuthGate redirects into the tabs automatically.
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign in.");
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
        <ScrollView
          contentContainerClassName="flex-grow justify-center px-6 py-10"
          keyboardShouldPersistTaps="handled"
        >
          <View className="mb-10">
            <View className="mb-4 h-14 w-14 items-center justify-center rounded-2xl bg-primary-600">
              <Text className="text-2xl font-bold text-white">EP</Text>
            </View>
            <Text className="text-3xl font-bold text-slate-900 dark:text-white">
              Welcome back
            </Text>
            <Text className="mt-2 text-base text-slate-500 dark:text-slate-400">
              Sign in to continue your exam prep.
            </Text>
          </View>

          <View className="gap-4">
            <Input
              label="Email"
              placeholder="you@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              value={email}
              onChangeText={setEmail}
            />
            <Input
              label="Password"
              placeholder="••••••••"
              secureTextEntry
              autoComplete="current-password"
              value={password}
              onChangeText={setPassword}
            />

            {error ? (
              <Text className="text-sm text-danger">{error}</Text>
            ) : null}

            <Button
              title="Sign In"
              onPress={handleSignIn}
              loading={loading}
              disabled={!email || !password}
              className="mt-2"
            />
          </View>

          <View className="mt-8 flex-row justify-center">
            <Text className="text-slate-500 dark:text-slate-400">
              Don&apos;t have an account?{" "}
            </Text>
            <Link href="/(auth)/sign-up" className="font-semibold text-primary-600 dark:text-primary-400">
              Sign up
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
