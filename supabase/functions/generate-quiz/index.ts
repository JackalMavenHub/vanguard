// ============================================================================
// generate-quiz — Supabase Edge Function (Deno)
//
// POST body: { "topic": "Drone Pilot", "count": 10, "difficulty": "medium" }
//
// Calls the Claude API to generate `count` multiple-choice questions about
// `topic`, then inserts them into the `questions` table (creating an `exams`
// row for the topic if one doesn't already exist).
//
// Auth: requires a valid Supabase user JWT in the Authorization header.
// Secrets required (set via `supabase secrets set`):
//   - CLAUDE_API_KEY
// Auto-injected by Supabase:
//   - SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const ANTHROPIC_API = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-opus-4-8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface GeneratedQuestion {
  question_text: string;
  options: string[];
  correct_answer_index: number;
  explanation: string;
}

// JSON schema that constrains Claude's output to exactly the shape we insert.
const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question_text: { type: "string" },
          options: {
            type: "array",
            items: { type: "string" },
          },
          correct_answer_index: { type: "integer", enum: [0, 1, 2, 3] },
          explanation: { type: "string" },
        },
        required: [
          "question_text",
          "options",
          "correct_answer_index",
          "explanation",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
} as const;

Deno.serve(async (req: Request) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const claudeKey = Deno.env.get("CLAUDE_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!claudeKey || !supabaseUrl || !serviceKey) {
      return json({ error: "Server is missing required environment variables." }, 500);
    }

    // --- Authenticate the caller ------------------------------------------
    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace("Bearer ", "");
    if (!jwt) return json({ error: "Missing Authorization header." }, 401);

    // A client scoped to the caller, used only to verify the JWT.
    const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: "Invalid or expired token." }, 401);

    // --- Parse and validate input -----------------------------------------
    const body = await req.json().catch(() => ({}));
    const topic: string = (body.topic ?? "").toString().trim();
    const count: number = clampInt(body.count ?? 10, 1, 20);
    const difficulty: string = ["easy", "medium", "hard"].includes(body.difficulty)
      ? body.difficulty
      : "medium";

    if (!topic) return json({ error: "`topic` is required." }, 400);

    // --- Ask Claude to generate the questions -----------------------------
    const generated = await generateQuestions(claudeKey, topic, count, difficulty);
    if (generated.length === 0) {
      return json({ error: "The model returned no questions." }, 502);
    }

    // --- Insert with the service-role client (bypasses RLS) ---------------
    const admin = createClient(supabaseUrl, serviceKey);

    // Find or create the exam for this topic/category.
    const examId = await findOrCreateExam(admin, topic, difficulty);

    const rows = generated
      // Defensive: only keep well-formed 4-option questions.
      .filter(
        (q) =>
          Array.isArray(q.options) &&
          q.options.length === 4 &&
          q.correct_answer_index >= 0 &&
          q.correct_answer_index < 4,
      )
      .map((q) => ({
        exam_id: examId,
        question_text: q.question_text,
        options: q.options,
        correct_answer_index: q.correct_answer_index,
        explanation: q.explanation ?? "",
      }));

    const { data: inserted, error: insertError } = await admin
      .from("questions")
      .insert(rows)
      .select("id");

    if (insertError) {
      return json({ error: `DB insert failed: ${insertError.message}` }, 500);
    }

    return json({
      exam_id: examId,
      inserted: inserted?.length ?? 0,
      topic,
      difficulty,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unexpected error.";
    return json({ error: message }, 500);
  }
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function generateQuestions(
  apiKey: string,
  topic: string,
  count: number,
  difficulty: string,
): Promise<GeneratedQuestion[]> {
  const prompt =
    `Generate ${count} ${difficulty}-difficulty multiple-choice practice ` +
    `questions for the exam topic "${topic}". Each question must have exactly ` +
    `4 answer options, exactly one correct answer, and a concise explanation ` +
    `(1-3 sentences) of why the correct answer is right. Make the questions ` +
    `realistic, non-trivial, and factually accurate for this domain. ` +
    `Vary the position of the correct answer across questions.`;

  const res = await fetch(ANTHROPIC_API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 8000,
      // Guarantee the response is valid JSON matching our schema.
      output_config: {
        format: {
          type: "json_schema",
          schema: OUTPUT_SCHEMA,
        },
      },
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Claude API error (${res.status}): ${errText}`);
  }

  const data = await res.json();

  if (data.stop_reason === "refusal") {
    throw new Error("The model declined to generate content for this topic.");
  }

  // With output_config.format, the first text block contains valid JSON.
  const textBlock = (data.content ?? []).find(
    (b: { type: string }) => b.type === "text",
  );
  if (!textBlock?.text) throw new Error("No text content in model response.");

  const parsed = JSON.parse(textBlock.text) as { questions: GeneratedQuestion[] };
  return parsed.questions ?? [];
}

async function findOrCreateExam(
  // deno-lint-ignore no-explicit-any
  admin: any,
  topic: string,
  difficulty: string,
): Promise<string> {
  const { data: existing } = await admin
    .from("exams")
    .select("id")
    .eq("category", topic)
    .limit(1)
    .maybeSingle();

  if (existing?.id) return existing.id as string;

  const { data: created, error } = await admin
    .from("exams")
    .insert({
      title: `${topic} — AI Generated`,
      category: topic,
      difficulty,
    })
    .select("id")
    .single();

  if (error) throw new Error(`Failed to create exam: ${error.message}`);
  return created.id as string;
}

function clampInt(value: unknown, min: number, max: number): number {
  const n = Math.floor(Number(value));
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
