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

export default function SignUpScreen() {
  const { signUp } = useAuth();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSignUp() {
    setError(null);
    setNotice(null);

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setLoading(true);
    try {
      await signUp(email.trim(), password, username.trim());
      // If email confirmation is enabled the AuthGate won't redirect yet.
      setNotice(
        "Account created! If email confirmation is on, check your inbox before signing in.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to sign up.");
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
              Create account
            </Text>
            <Text className="mt-2 text-base text-slate-500 dark:text-slate-400">
              Start acing your niche exams today.
            </Text>
          </View>

          <View className="gap-4">
            <Input
              label="Username"
              placeholder="dronepilot99"
              autoCapitalize="none"
              value={username}
              onChangeText={setUsername}
            />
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
              placeholder="At least 6 characters"
              secureTextEntry
              autoComplete="new-password"
              value={password}
              onChangeText={setPassword}
            />

            {error ? (
              <Text className="text-sm text-danger">{error}</Text>
            ) : null}
            {notice ? (
              <Text className="text-sm text-success">{notice}</Text>
            ) : null}

            <Button
              title="Sign Up"
              onPress={handleSignUp}
              loading={loading}
              disabled={!email || !password || !username}
              className="mt-2"
            />
          </View>

          <View className="mt-8 flex-row justify-center">
            <Text className="text-slate-500 dark:text-slate-400">
              Already have an account?{" "}
            </Text>
            <Link href="/(auth)/sign-in" className="font-semibold text-primary-600 dark:text-primary-400">
              Sign in
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
