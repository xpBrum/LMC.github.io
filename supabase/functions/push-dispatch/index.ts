import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

type PushJob = {
  job_id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
  kind: "change" | "reminder" | "test";
};

function isAllowedEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && !url.username && !url.password
      && (!url.port || url.port === "443")
      && (host === "fcm.googleapis.com"
        || host === "updates.push.services.mozilla.com"
        || host === "web.push.apple.com"
        || host.endsWith(".push.apple.com")
        || host.endsWith(".notify.windows.com"));
  } catch {
    return false;
  }
}

Deno.serve(async (request) => {
  const secret = Deno.env.get("LMC_PUSH_DISPATCH_SECRET");
  const supplied = request.headers.get("x-lmc-push-secret") ?? "";
  if (!secret) return new Response("Serviço não configurado.", { status: 503 });
  const expectedBytes = Buffer.from(secret);
  const suppliedBytes = Buffer.from(supplied);
  if (request.method !== "POST" || suppliedBytes.length !== expectedBytes.length
    || !timingSafeEqual(suppliedBytes, expectedBytes)) {
    return new Response("Não autorizado.", { status: 401 });
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publicKey = Deno.env.get("LMC_VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("LMC_VAPID_PRIVATE_KEY");
  if (!projectUrl || !serviceKey || !publicKey || !privateKey) {
    console.error("Configuração de push incompleta.");
    return new Response("Serviço não configurado.", { status: 503 });
  }

  webpush.setVapidDetails("mailto:security@lmc.app.br", publicKey, privateKey);
  const client = createClient(projectUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.rpc("push_collect_and_claim", { p_limit: 25 });
  if (error) {
    console.error("Não foi possível consultar a fila push.", error);
    return new Response("Falha ao consultar fila.", { status: 500 });
  }

  let failures = 0;
  for (const job of (data ?? []) as PushJob[]) {
    let result = "delivered";
    if (!isAllowedEndpoint(job.endpoint)) {
      result = "expired";
    } else {
      try {
        await webpush.sendNotification(
          { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth_key } },
          JSON.stringify({ kind: job.kind }),
          { TTL: job.kind === "reminder" ? 300 : 3600, timeout: 3000 },
        );
      } catch (sendError) {
        const status = typeof sendError === "object" && sendError !== null
          && "statusCode" in sendError ? sendError.statusCode : undefined;
        result = status === 404 || status === 410 ? "expired" : "retry";
        if (result === "retry") {
          failures += 1;
          console.error("Falha no envio push; será tentado novamente.", status);
        }
      }
    }
    const { error: finishError } = await client.rpc("push_finish", {
      p_job_id: job.job_id, p_result: result,
    });
    if (finishError) {
      failures += 1;
      console.error("Não foi possível atualizar a fila push.", finishError);
    }
  }
  return new Response(JSON.stringify({ processed: data?.length ?? 0, failures }), {
    status: failures ? 500 : 200,
    headers: { "Content-Type": "application/json" },
  });
});
