import { Pressable, Text, View } from "react-native";

import { cn } from "../lib/cn";

interface SegmentedControlProps<T extends string> {
  options: readonly { label: string; value: T }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/** A simple theme-aware segmented control (single-select pill row). */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className,
}: SegmentedControlProps<T>) {
  return (
    <View
      className={cn(
        "flex-row rounded-xl bg-slate-100 p-1 dark:bg-slate-800",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(opt.value)}
            className={cn(
              "flex-1 items-center justify-center rounded-lg py-2",
              active && "bg-white shadow-sm dark:bg-slate-600",
            )}
          >
            <Text
              className={cn(
                "text-sm font-semibold",
                active
                  ? "text-primary-600 dark:text-primary-300"
                  : "text-slate-500 dark:text-slate-400",
              )}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
