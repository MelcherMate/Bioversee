// Supabase Edge Function: ai-agent
// Deploy: supabase functions deploy ai-agent --no-verify-jwt
// (the function checks the user's token itself, like the other functions here;
// without a valid signed-in user it answers 401)
//
// The Bioversee agent, powered by Mistral AI. The website sends the chat; the
// function checks who is asking, counts the message against that user's hourly
// budget (public.ai_agent_take_message) and streams Mistral's answer back.
// Everything the agent reads or changes goes through a Supabase client that
// carries the user's own token, so it can see and do exactly what the user can.
//
// Secrets (supabase secrets set ...):
//   MISTRAL_API_KEY          required, never put it in the website or in .env
//   MISTRAL_MODEL            optional, default mistral-medium-latest (needs tool calling)
//   AI_AGENT_HOURLY_LIMIT    optional, messages per user and hour, default 30
//   SUPABASE_URL, SUPABASE_ANON_KEY (auto-injected)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleChat, type AgentDb } from "./handler.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const header = req.headers.get("Authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (token.split(".").length !== 3) return json({ error: "unauthorized" }, 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return json({ error: "unauthorized" }, 401);

  const limit = Number(Deno.env.get("AI_AGENT_HOURLY_LIMIT"));
  return handleChat(
    req,
    {
      db: db as unknown as AgentDb,
      userId: data.user.id,
      mistralKey: Deno.env.get("MISTRAL_API_KEY")?.trim() ?? "",
      model: Deno.env.get("MISTRAL_MODEL")?.trim() || "mistral-medium-latest",
      hourlyLimit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 30,
    },
    corsHeaders,
  );
});
