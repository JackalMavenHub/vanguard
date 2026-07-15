import { createContext, useContext, useEffect, useState } from "react";
import type { PropsWithChildren } from "react";
import type { Session } from "@supabase/supabase-js";

import { supabase } from "./supabase";

interface AuthContextValue {
  session: Session | null;
  /** True until the initial session lookup completes. */
  initializing: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, username: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * Provides the Supabase auth session to the whole app and exposes the auth
 * actions. Mounted once at the root layout.
 */
export function SupabaseProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    // Hydrate the persisted session on mount.
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setInitializing(false);
    });

    // Keep state in sync with sign-in / sign-out / token refresh.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });

    return () => subscription.unsubscribe();
  }, []);

  const value: AuthContextValue = {
    session,
    initializing,

    async signIn(email, password) {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
    },

    async signUp(email, password, username) {
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) throw error;

      // Create the matching profile row. If email confirmation is enabled the
      // user may be null here; the profile can also be created via a DB trigger
      // (see the migration) — this is a belt-and-suspenders upsert.
      if (data.user) {
        await supabase
          .from("profiles")
          .upsert({ id: data.user.id, username })
          .throwOnError();
      }
    },

    async signOut() {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within a SupabaseProvider");
  }
  return ctx;
}
