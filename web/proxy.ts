import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { SUPABASE_KEY, SUPABASE_URL } from "@/lib/env";

// Keeps the Supabase session cookie fresh and sends signed-out visitors to
// /login. Pages still check membership themselves (RLS has the final word).

const PUBLIC = ["/login", "/join"];

export async function proxy(request: NextRequest) {
  request.headers.set("x-hoops-now", String(Date.now()));
  request.headers.set("x-hoops-date", request.nextUrl.searchParams.get("d") ?? "");
  if (process.env.HOOPSEDGE_DEMO === "1" && !process.env.VERCEL) return NextResponse.next({ request });

  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    SUPABASE_URL,
    SUPABASE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // getUser() validates the session with Supabase Auth and refreshes it when needed
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(`${p}/`));
  if (!user && !isPublic && !path.startsWith("/api/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = path === "/" ? "" : `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  }
  if (user && isPublic) {
    // already signed in: an invite link goes to the join-a-group form instead
    const code = request.nextUrl.searchParams.get("code");
    const url = request.nextUrl.clone();
    url.pathname = path.startsWith("/join") && code ? "/you" : "/";
    url.search = path.startsWith("/join") && code ? `?join=${encodeURIComponent(code)}` : "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|ufc-assets/|favicon.ico|icon.svg|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
