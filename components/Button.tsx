import {
  ActivityIndicator,
  Pressable,
  Text,
  type PressableProps,
} from "react-native";

import { cn } from "../lib/cn";

type Variant = "primary" | "secondary" | "outline";

interface ButtonProps extends Omit<PressableProps, "children"> {
  title: string;
  variant?: Variant;
  loading?: boolean;
}

const containerStyles: Record<Variant, string> = {
  primary: "bg-primary-600 active:bg-primary-700",
  secondary: "bg-slate-200 active:bg-slate-300 dark:bg-slate-700 dark:active:bg-slate-600",
  outline:
    "border border-primary-600 bg-transparent active:bg-primary-50 dark:active:bg-primary-900/30",
};

const textStyles: Record<Variant, string> = {
  primary: "text-white",
  secondary: "text-slate-900 dark:text-white",
  outline: "text-primary-600 dark:text-primary-400",
};

/** A reusable, theme-aware pressable button. */
export function Button({
  title,
  variant = "primary",
  loading = false,
  disabled,
  className,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <Pressable
      accessibilityRole="button"
      disabled={isDisabled}
      className={cn(
        "h-12 flex-row items-center justify-center rounded-xl px-5",
        containerStyles[variant],
        isDisabled && "opacity-50",
        className,
      )}
      {...rest}
    >
      {loading ? (
        <ActivityIndicator color={variant === "primary" ? "#fff" : "#4F46E5"} />
      ) : (
        <Text className={cn("text-base font-semibold", textStyles[variant])}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}
