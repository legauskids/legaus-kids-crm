"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/guards";
import { desligarTokenClaudeDuet, gerarTokenClaudeDuet } from "@/lib/server/arte-pronta";

// Token só do Claude Duet pra mandar artes prontas pro Marketing (2026-12-20).
// Só administrador. O token volta uma vez, pra copiar; o banco guarda o hash.

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function gerarTokenClaudeDuetAction(): Promise<Resultado<{ token: string }>> {
  try {
    const user = await requireUser();
    if (!user.isAdmin) return { ok: false, error: "Só o administrador gera o token do Claude Duet." };
    const token = await gerarTokenClaudeDuet(user.id);
    revalidatePath("/configuracoes");
    return { ok: true, token };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Não consegui gerar o token." };
  }
}

export async function desligarTokenClaudeDuetAction(): Promise<Resultado> {
  try {
    const user = await requireUser();
    if (!user.isAdmin) return { ok: false, error: "Só o administrador desliga o token do Claude Duet." };
    await desligarTokenClaudeDuet();
    revalidatePath("/configuracoes");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Não consegui desligar." };
  }
}
