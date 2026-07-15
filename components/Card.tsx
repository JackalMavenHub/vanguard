import { View, type ViewProps } from "react-native";

import { cn } from "../lib/cn";

/** A simple surface card that adapts to light/dark mode. */
export function Card({ className, children, ...rest }: ViewProps) {
  return (
    <View
      className={cn(
        "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm",
        "dark:border-slate-700 dark:bg-slate-800",
        className,
      )}
      {...rest}
    >
      {children}
    </View>
  );
}
