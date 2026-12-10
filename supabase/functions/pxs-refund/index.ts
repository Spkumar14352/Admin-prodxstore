// Supabase Edge Function: pxs-refund
// Refunds a Razorpay payment for an admin and marks the transaction refunded.
// Secrets (set with `supabase secrets set ...`, never in config.js):
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided automatically.
import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = Deno.env.get("ADMIN_ORIGIN") ?? "https://admin.prodxstore.com";
const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // 1. Who is calling? Must be a signed-in admin.
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "Not signed in" }, 401);
  const { data: isAdmin } = await userClient.rpc("is_admin", { _user_id: user.id });
  if (isAdmin !== true) return json({ error: "Admins only" }, 403);

  // 2. Load the transaction with the service role (server side only).
  const { transaction_id } = await req.json().catch(() => ({}));
  if (!transaction_id) return json({ error: "transaction_id required" }, 400);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: tx, error } = await admin.from("pxs_transactions").select("*").eq("id", transaction_id).single();
  if (error || !tx) return json({ error: "Transaction not found" }, 404);
  if (tx.payment_env !== "live") return json({ error: "Not a live payment" }, 400);
  if (!["success", "captured", "paid"].includes(String(tx.status).toLowerCase()))
    return json({ error: `Status is ${tx.status}, not refundable` }, 400);
  if (!tx.razorpay_payment_id) return json({ error: "No Razorpay payment id" }, 400);

  // 3. Full refund at Razorpay. The amount comes from the database, never from the browser.
  const auth = btoa(`${Deno.env.get("RAZORPAY_KEY_ID")}:${Deno.env.get("RAZORPAY_KEY_SECRET")}`);
  const r = await fetch(`https://api.razorpay.com/v1/payments/${tx.razorpay_payment_id}/refund`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: tx.amount_paise, notes: { invoice_no: tx.invoice_no, by: user.email } }),
  });
  const refund = await r.json();
  if (!r.ok) return json({ error: refund?.error?.description ?? "Razorpay refund failed" }, 502);

  // 4. Record it.
  await admin.from("pxs_transactions")
    .update({ status: "refunded", raw: { ...(tx.raw ?? {}), refund }, updated_at: new Date().toISOString() })
    .eq("id", tx.id);
  if (tx.order_id) await admin.from("pxs_orders").update({ status: "refunded", updated_at: new Date().toISOString() }).eq("id", tx.order_id);

  return json({ ok: true, refund_id: refund.id });
});
