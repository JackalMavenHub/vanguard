import { View } from "react-native";

import { cn } from "../lib/cn";

interface ProgressBarProps {
  /** 0..1 */
  progress: number;
  className?: string;
}

/** A thin, theme-aware progress bar. */
export function ProgressBar({ progress, className }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(1, progress));

  return (
    <View
      accessibilityRole="progressbar"
      className={cn(
        "h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700",
        className,
      )}
    >
      <View
        className="h-full rounded-full bg-primary-600"
        style={{ width: `${clamped * 100}%` }}
      />
    </View>
  );
}
