import { supabase } from "./supabase";
import type { QuestionRow } from "./database.types";

/**
 * Fetch up to `count` random questions for a given exam category
 * (e.g. "Drone Pilot"). We select questions belonging to any exam in that
 * category, then shuffle client-side and slice — this avoids requiring a
 * Postgres RANDOM() ordering RPC while still giving a fresh quiz each time.
 */
export async function fetchRandomQuestions(
  category: string,
  count = 10,
): Promise<QuestionRow[]> {
  // First resolve which exams belong to this category.
  const { data: exams, error: examsError } = await supabase
    .from("exams")
    .select("id")
    .eq("category", category);

  if (examsError) throw examsError;
  if (!exams || exams.length === 0) return [];

  const examIds = exams.map((e) => e.id);

  const { data: questions, error: questionsError } = await supabase
    .from("questions")
    .select("*")
    .in("exam_id", examIds)
    // Deliberate trade-off: pull a bounded pool (5x the quiz size) and shuffle
    // locally rather than transferring an entire category's question bank on
    // every quiz. For perfectly-uniform sampling across a large bank, move the
    // randomization server-side (e.g. an `order by random()` RPC) instead.
    .limit(count * 5);

  if (questionsError) throw questionsError;
  if (!questions) return [];

  return shuffle(questions).slice(0, count);
}

/** Fetch the list of distinct exam categories available. */
export async function fetchCategories(): Promise<string[]> {
  const { data, error } = await supabase.from("exams").select("category");
  if (error) throw error;
  const set = new Set((data ?? []).map((row) => row.category));
  return Array.from(set).sort();
}

/**
 * Record whether the user answered a question correctly. Best-effort: a failed
 * write shouldn't block the quiz UI, so callers may ignore the returned error.
 */
export async function recordAnswer(
  userId: string,
  questionId: string,
  isCorrect: boolean,
): Promise<void> {
  const { error } = await supabase.from("progress").insert({
    user_id: userId,
    question_id: questionId,
    is_correct: isCorrect,
  });
  if (error) throw error;
}

/**
 * Trigger the `generate-quiz` edge function to create fresh AI questions for a
 * topic. Returns the number of questions inserted. The user's JWT is attached
 * automatically by supabase-functions.
 */
export async function generateQuiz(
  topic: string,
  count = 10,
  difficulty: "easy" | "medium" | "hard" = "medium",
): Promise<{ inserted: number; exam_id: string }> {
  const { data, error } = await supabase.functions.invoke("generate-quiz", {
    body: { topic, count, difficulty },
  });
  if (error) throw error;
  return data as { inserted: number; exam_id: string };
}

/** Fisher–Yates shuffle (immutable). */
function shuffle<T>(input: T[]): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
