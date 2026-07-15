import { Text, TextInput, View, type TextInputProps } from "react-native";

import { cn } from "../lib/cn";

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
}

/** A labelled text input, theme-aware, with an optional error message. */
export function Input({ label, error, className, ...rest }: InputProps) {
  return (
    <View className="w-full">
      {label ? (
        <Text className="mb-1.5 text-sm font-medium text-slate-700 dark:text-slate-300">
          {label}
        </Text>
      ) : null}
      <TextInput
        placeholderTextColor="#94A3B8"
        className={cn(
          "h-12 rounded-xl border border-slate-300 bg-white px-4 text-base text-slate-900",
          "dark:border-slate-600 dark:bg-slate-800 dark:text-white",
          error && "border-danger",
          className,
        )}
        {...rest}
      />
      {error ? (
        <Text className="mt-1 text-sm text-danger">{error}</Text>
      ) : null}
    </View>
  );
}
