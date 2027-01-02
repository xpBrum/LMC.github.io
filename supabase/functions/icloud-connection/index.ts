import { createClient } from "npm:@supabase/supabase-js@2";
import { DAVClient } from "npm:tsdav@2.5.3";
import { connectICloud } from "../_shared/icloud-caldav.mjs";
import { createICloudHandler } from "../_shared/icloud-connection.mjs";

Deno.serve(createICloudHandler({
  createClient,
  connectICloud,
  DAVClient,
  env: (name: string) => Deno.env.get(name),
}));
