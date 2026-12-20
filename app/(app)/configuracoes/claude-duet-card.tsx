"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Copy, KeyRound, Loader2, Power } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { desligarTokenClaudeDuetAction, gerarTokenClaudeDuetAction } from "@/app/(app)/configuracoes/claude-duet-actions";

export type TokenClaudeDuetVM = { criadoEm: string; ultimoUsoEm: string | null } | null;

function quando(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "ainda não usou";
}

/**
 * Artes prontas do Claude Duet (2026-12-20): o token que a sessão do Marcos na
 * nuvem usa pra mandar a imagem aprovada e o CRM agendar no Instagram.
 */
export function ClaudeDuetCard({ situacao, endereco }: { situacao: TokenClaudeDuetVM; endereco: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [tokenNovo, setTokenNovo] = useState<string | null>(null);

  function gerar() {
    if (situacao && !confirm("Gerar outro token? O atual para de funcionar na hora — o Claude Duet vai precisar do novo.")) return;
    startTransition(async () => {
      const r = await gerarTokenClaudeDuetAction();
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setTokenNovo(r.token);
      router.refresh();
    });
  }

  function desligar() {
    if (!confirm("Desligar o token do Claude Duet? Ele não consegue mais mandar artes até você gerar outro. O que já está agendado continua.")) return;
    startTransition(async () => {
      const r = await desligarTokenClaudeDuetAction();
      if (r.ok) toast.success("Token desligado.");
      else toast.error(r.error);
      setTokenNovo(null);
      router.refresh();
    });
  }

  return (
    <section className="max-w-3xl space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <KeyRound className="size-5 text-primary" />
          Artes prontas do Claude Duet
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={pending} onClick={gerar}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
            {situacao ? "Gerar outro token" : "Gerar token"}
          </Button>
          {situacao && (
            <Button variant="ghost" size="sm" className="text-destructive" disabled={pending} onClick={desligar}>
              <Power className="size-4" />
              Desligar
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Com este token, a sua sessão do Claude Duet na nuvem manda a arte que você aprovou no chat e o CRM já agenda no Instagram, sem mexer na imagem. Você recebe a
        arte no Telegram com o botão Cancelar agendamento.
      </p>
      {situacao ? (
        <p className="flex items-center gap-2 text-sm">
          <CheckCircle2 className="size-4 text-success" />
          Ligado desde {quando(situacao.criadoEm)} · último uso: {quando(situacao.ultimoUsoEm)}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Desligado: nenhum token gerado.</p>
      )}
      {tokenNovo && (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
          <p className="text-sm font-medium">Copie agora — este token não aparece de novo.</p>
          <div className="flex gap-2">
            <Input readOnly value={tokenNovo} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button
              variant="outline"
              onClick={() => navigator.clipboard.writeText(tokenNovo).then(() => toast.success("Token copiado."), () => toast.error("Não consegui copiar — selecione e copie à mão."))}
            >
              <Copy className="size-4" />
              Copiar
            </Button>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>No claude.ai, abra as configurações do ambiente da nuvem que o Claude Duet usa.</li>
            <li>
              Crie a variável <span className="font-mono">CRM_ARTE_PRONTA_TOKEN</span> e cole o token como valor.
            </li>
            <li>
              Libere o acesso de rede a <span className="font-mono">crm.legauskids.com.br</span>.
            </li>
            <li>Não mande o token por mensagem nem cole em conversa — só nesse lugar.</li>
          </ol>
          <p className="text-xs text-muted-foreground">
            Endereço que o Claude Duet chama: <span className="font-mono">{endereco}</span>
          </p>
        </div>
      )}
    </section>
  );
}
