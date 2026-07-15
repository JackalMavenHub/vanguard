/**
 * Types that mirror the Supabase schema created in
 * `supabase/migrations/0001_init.sql`. Keeping these hand-written keeps the app
 * strictly typed without requiring the Supabase CLI codegen step, but you can
 * regenerate them any time with:
 *
 *   supabase gen types typescript --project-id <ref> > lib/database.types.ts
 */

export type SubscriptionStatus = "free" | "pro" | "lifetime";
export type Difficulty = "easy" | "medium" | "hard";

/** A single multiple-choice question as stored in Postgres. */
export interface QuestionRow {
  id: string;
  exam_id: string;
  question_text: string;
  /** Exactly 4 answer choices. Stored as jsonb. */
  options: string[];
  correct_answer_index: number;
  explanation: string;
  created_at: string;
}

export interface ExamRow {
  id: string;
  title: string;
  category: string;
  difficulty: Difficulty;
  created_at: string;
}

export interface ProfileRow {
  id: string;
  username: string | null;
  avatar_url: string | null;
  subscription_status: SubscriptionStatus;
  created_at: string;
  updated_at: string;
}

export interface ProgressRow {
  id: string;
  user_id: string;
  question_id: string;
  is_correct: boolean;
  answered_at: string;
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: Partial<ProfileRow> & { id: string };
        Update: Partial<ProfileRow>;
      };
      exams: {
        Row: ExamRow;
        Insert: Partial<ExamRow> & { title: string; category: string };
        Update: Partial<ExamRow>;
      };
      questions: {
        Row: QuestionRow;
        Insert: Omit<QuestionRow, "id" | "created_at"> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<QuestionRow>;
      };
      progress: {
        Row: ProgressRow;
        Insert: Omit<ProgressRow, "id" | "answered_at"> & {
          id?: string;
          answered_at?: string;
        };
        Update: Partial<ProgressRow>;
      };
    };
  };
}
