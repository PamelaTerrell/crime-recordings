import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export function withoutProviderTokens(authOrigin: string): typeof fetch {
  const tokenUrl = new URL("/auth/v1/token", authOrigin);
  return async (input, init) => {
    const response = await fetch(input, init);
    const target = new URL(input instanceof Request ? input.url : input);
    if (!response.ok || target.origin !== tokenUrl.origin ||
        target.pathname !== tokenUrl.pathname || target.searchParams.get("grant_type") !== "pkce") {
      return response;
    }

    // Auth JS persists the exchange result before returning it to the caller.
    const payload = await response.json();
    delete payload.provider_token;
    delete payload.provider_refresh_token;
    return Response.json(payload, { status: response.status });
  };
}

export async function createClient(options?: { discardProviderTokens?: boolean; secureOAuthVerifier?: boolean }) {
  const cookieStore = await cookies();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabasePublishableKey) {
    throw new Error("Missing Supabase environment variables.");
  }

  return createServerClient(supabaseUrl, supabasePublishableKey, {
    ...(options?.discardProviderTokens ? { global: { fetch: withoutProviderTokens(supabaseUrl) } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },

      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options: attributes }) => {
            const secureVerifier = options?.secureOAuthVerifier && name.endsWith("-code-verifier");
            cookieStore.set(name, value, secureVerifier
              ? { ...attributes, httpOnly: true, secure: true, sameSite: "lax" }
              : attributes);
          });
        } catch {
          // Server Components cannot always write cookies.
          // Middleware will handle session refresh later.
        }
      },
    },
  });
}