import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth/constants";

// Checagem barata (só presença do cookie); a verificação completa do JWT
// acontece em requireUser() dentro de cada Server Component/action.
export function middleware(request: NextRequest) {
  const hasSession = request.cookies.has(SESSION_COOKIE_NAME);

  if (!hasSession) {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // fontes-marca: Baloo 2 e Nunito (OFL) da prévia do editor de posts.
    // legaus-logo.png: aparece no link público do orçamento, pra quem não tem login.
    // api/marketing/videos: o agente chama a leitura do vídeo por link assinado, sem cookie
    // (2026-12-07); a rota confere a assinatura ou a sessão ela mesma.
    "/((?!login|publico|api/auth|api/integracoes|api/agente|api/telegram|api/push|api/pdf|api/imagem|api/marketing/videos|fontes-marca|_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|manifest.webmanifest|legaus-logo\\.png|logo-mark.*\\.svg|icon-.*\\.png).*)",
  ],
};
