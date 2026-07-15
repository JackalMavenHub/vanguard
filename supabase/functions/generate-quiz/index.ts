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

// Per-user guardrails for the paid generation path.
const DAILY_GENERATION_LIMIT = 10; // successful generations per user per day
const MAX_TOPIC_LENGTH = 100; // characters
const CLAUDE_TIMEOUT_MS = 60_000; // abort a stalled provider call

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Signals an upstream/provider failure that should surface as HTTP 502. */
class GatewayError extends Error {}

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
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

    if (!claudeKey || !supabaseUrl || !serviceKey || !anonKey) {
      return json({ error: "Server is missing required environment variables." }, 500);
    }

    // --- Authenticate the caller ------------------------------------------
    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace("Bearer ", "");
    if (!jwt) return json({ error: "Missing Authorization header." }, 401);

    // A client scoped to the caller, used only to verify the JWT.
    const userClient = createClient(supabaseUrl, anonKey, {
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
    if (topic.length > MAX_TOPIC_LENGTH) {
      return json(
        { error: `\`topic\` must be at most ${MAX_TOPIC_LENGTH} characters.` },
        400,
      );
    }

    // The service-role client bypasses RLS for quota + writes.
    const admin = createClient(supabaseUrl, serviceKey);

    // --- Enforce a per-user daily quota BEFORE spending Claude tokens ------
    // Atomic check-and-consume so concurrent calls can't slip past the limit,
    // and so abuse can't run up the paid generation path.
    const { data: allowed, error: quotaError } = await admin.rpc(
      "consume_generation_quota",
      {
        p_user_id: user.id,
        p_topic: topic,
        p_count: count,
        p_daily_limit: DAILY_GENERATION_LIMIT,
      },
    );
    if (quotaError) {
      return json({ error: `Quota check failed: ${quotaError.message}` }, 500);
    }
    if (allowed === false) {
      return json(
        {
          error: `Daily generation limit reached (${DAILY_GENERATION_LIMIT}/day). Try again tomorrow.`,
        },
        429,
      );
    }

    // --- Ask Claude to generate the questions -----------------------------
    const generated = await generateQuestions(claudeKey, topic, count, difficulty);
    if (generated.length === 0) {
      return json({ error: "The model returned no questions." }, 502);
    }

    // Keep only well-formed 4-option questions.
    const rows = generated
      .filter(
        (q) =>
          Array.isArray(q.options) &&
          q.options.length === 4 &&
          q.correct_answer_index >= 0 &&
          q.correct_answer_index < 4,
      )
      .map((q) => ({
        question_text: q.question_text,
        options: q.options,
        correct_answer_index: q.correct_answer_index,
        explanation: q.explanation ?? "",
      }));

    // Every generated question could be malformed — don't create an empty exam.
    if (rows.length === 0) {
      return json({ error: "The model returned no valid questions." }, 502);
    }

    // --- Create the exam and insert questions atomically (single txn) -----
    const { data: result, error: rpcError } = await admin
      .rpc("insert_generated_quiz", {
        p_topic: topic,
        p_difficulty: difficulty,
        p_questions: rows,
      })
      .single();

    if (rpcError) {
      return json({ error: `DB insert failed: ${rpcError.message}` }, 500);
    }

    return json({
      exam_id: result?.exam_id ?? null,
      inserted: result?.inserted_count ?? 0,
      topic,
      difficulty,
    });
  } catch (e) {
    if (e instanceof GatewayError) {
      return json({ error: e.message }, 502);
    }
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

  // Bound the provider call so a stalled response can't pin the Edge Function
  // open until platform termination.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CLAUDE_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(ANTHROPIC_API, {
      method: "POST",
      signal: controller.signal,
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
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new GatewayError("The question generator timed out. Please retry.");
    }
    throw e;
  } finally {
    clearTimeout(timeout);
  }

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
