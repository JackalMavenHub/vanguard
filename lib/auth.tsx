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

      // The DB trigger (see the migration) already creates the profile row, so
      // this client-side upsert is only a belt-and-suspenders username write.
      // With email confirmation enabled, signUp can return `data.user` while
      // `data.session` is still null — running the upsert then would be an
      // unauthenticated write that the profiles RLS policy rejects. Only write
      // when we actually have an active session.
      if (data.user && data.session) {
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
