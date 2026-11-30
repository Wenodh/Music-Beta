// Supabase Edge Function: send-push-notification
//
// This endpoint is intentionally fail-closed until authenticated Web Push
// delivery, subscription storage, and idempotency are implemented. Returning
// "delivered" here would silently lose notifications while reporting success.

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

serve(async (req: Request) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders });
    }

    if (req.method !== 'POST') {
        return new Response(JSON.stringify({ error: 'Method not allowed' }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            status: 405,
        });
    }

    // Do not accept or acknowledge notification requests until the server-side
    // sender/recipient authorization and actual Web Push transport are ready.
    return new Response(JSON.stringify({
        status: 'not_implemented',
        error: 'Push delivery is not configured. Use in-app notifications.',
    }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 501,
    });
});
