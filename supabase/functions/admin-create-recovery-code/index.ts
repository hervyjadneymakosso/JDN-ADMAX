import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Méthode non autorisée." }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return reply({ error: "Connexion administrateur requise." }, 401);

  const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return reply({ error: "Session invalide." }, 401);

  const admin = createClient(url, service);
  const { data: adminProfile } = await admin.from("profiles").select("role").eq("id", authData.user.id).maybeSingle();
  if (adminProfile?.role !== "admin") return reply({ error: "Accès réservé à l'administration." }, 403);

  let userId = "";
  try { userId = String((await req.json()).user_id || ""); } catch { return reply({ error: "Données invalides." }, 400); }
  if (!/^[0-9a-f-]{36}$/i.test(userId) || userId === authData.user.id) return reply({ error: "Compte cible invalide." }, 400);

  const { data: target, error: targetError } = await admin.from("profiles").select("id,full_name").eq("id", userId).maybeSingle();
  if (targetError || !target) return reply({ error: "Utilisateur introuvable." }, 404);
  const { data: targetRole } = await admin.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (targetRole?.role === "admin") return reply({ error: "La récupération des comptes administrateurs doit passer par une procédure de sécurité distincte." }, 403);

  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const random = new Uint8Array(12);
  crypto.getRandomValues(random);
  const code = [...random].map(n => alphabet[n % alphabet.length]).join("");
  const codeHash = await sha256(code);
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const { error: insertError } = await admin.from("account_recovery_codes").insert({
    user_id: userId, code_hash: codeHash, expires_at: expiresAt, created_by: authData.user.id
  });
  if (insertError) return reply({ error: "Erreur Supabase lors de l’enregistrement : " + insertError.message }, 500);

  // Le code en clair n'est retourné qu'une fois à l'administrateur.
  return reply({ code, expires_at: expiresAt, user: target.full_name || "Utilisateur" });
});
