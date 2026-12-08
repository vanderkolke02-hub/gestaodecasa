// ============================================================================
// HOME CENTER — Edge Function "ler-pdf"
// Lê fatura de cartão ou extrato bancário em PDF com o Google Gemini e devolve
// os lançamentos para a Conciliação do Financeiro (nada é gravado aqui).
//
// Segredos (Supabase → Edge Functions → Secrets):
//   GEMINI_API_KEY  — chave do Google AI Studio (obrigatório)
//   GEMINI_MODEL    — opcional (padrão: gemini-3.5-flash; se estiver ocupado tenta outros)
// Só membros de uma família do Home Center conseguem usar.
// ============================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const LIMITE_BYTES = 15 * 1024 * 1024;

const REGRAS_COMUNS = `
Responda APENAS com JSON neste formato:
{"conta":"NOME DO BANCO/CARTÃO","total":1234.56,"vencimento":"AAAA-MM-DD","lancamentos":[{"data":"AAAA-MM-DD","descricao":"TEXTO","valor":-123.45}]}
Regras:
- data: formato AAAA-MM-DD. Se o ano não aparecer na linha, deduza pelo período do documento.
- descricao: nome do estabelecimento ou histórico como aparece no documento, sem o "R$". Compra parcelada: mantenha a parcela no fim no formato "03/10" (parcela atual/total), ex.: "AMAZON MARKETPLACE 03/10".
- valor: número decimal com ponto. NEGATIVO para saídas/gastos/débitos, POSITIVO para entradas/créditos/estornos.
- Ignore saldos (anterior, do dia, final), totais, subtotais, limites e linhas de resumo.
- Inclua TODOS os lançamentos individuais, de todas as páginas.`;

const PROMPTS: Record<string, string> = {
  fatura: `Você é um extrator de dados financeiros. Este PDF é uma FATURA DE CARTÃO DE CRÉDITO brasileira.
Extraia cada compra/lançamento da fatura.
- data: a data da compra mostrada na linha.
- Compras e tarifas são NEGATIVAS; estornos e créditos são POSITIVOS.
- NÃO inclua o pagamento da fatura anterior ("PAGAMENTO", "PAGTO FATURA" etc.).
- Parcelas: mantenha a indicação no fim da descrição, no formato "(3/10)".
- total: o "total desta fatura" / "valor total a pagar" impresso no documento, como número POSITIVO.
- vencimento: a data de VENCIMENTO desta fatura, no formato AAAA-MM-DD (campo no topo do JSON).
${REGRAS_COMUNS}`,
  extrato: `Você é um extrator de dados financeiros. Este PDF é um EXTRATO DE CONTA BANCÁRIA brasileira.
Extraia cada movimentação (PIX, TED, boletos, débitos, tarifas, salários, rendimentos...).
- data: a data da movimentação.
- total: use null (extrato não tem total a pagar).
- vencimento: use null.
${REGRAS_COMUNS}`,
};

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return resposta({ erro: 'Use POST.' }, 405);

  try {
    // 1) Quem chama precisa estar logado e fazer parte de uma família
    const auth = req.headers.get('Authorization') || '';
    const chavePublica = Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey') || '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, chavePublica, {
      global: { headers: { Authorization: auth } },
    });
    const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (!u?.user) return resposta({ erro: 'Faça login para ler PDFs.' }, 401);
    const { data: familia } = await sb.rpc('minha_familia');
    if (!familia) return resposta({ erro: 'Entre numa família para ler PDFs.' }, 403);

    // 2) Entrada
    // pdf: arquivo em base64 · texto: conteúdo já extraído no aparelho (PDF com senha)
    const { pdf, texto: textoPdf, tipo } = await req.json();
    const temPdf = typeof pdf === 'string' && pdf.length > 0;
    const temTexto = typeof textoPdf === 'string' && textoPdf.trim().length > 0;
    if (!temPdf && !temTexto) return resposta({ erro: 'Envie o PDF.' }, 400);
    if (temPdf && pdf.length * 0.75 > LIMITE_BYTES) return resposta({ erro: 'PDF grande demais (máx. 15 MB).' }, 413);
    if (temTexto && textoPdf.length > 400000) return resposta({ erro: 'Texto do PDF grande demais.' }, 413);
    const prompt = PROMPTS[tipo] || PROMPTS.extrato;

    const chave = Deno.env.get('GEMINI_API_KEY');
    if (!chave) return resposta({ erro: 'A chave do Gemini ainda não foi configurada no Supabase.' }, 500);
    const preferido = Deno.env.get('GEMINI_MODEL');
    const modelos = [...new Set([preferido, 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))] as string[];

    // 3) Gemini — se um modelo estiver ocupado/indisponível, tenta o próximo
    const pedido = JSON.stringify({
      contents: [{
        parts: temPdf
          ? [{ text: prompt }, { inline_data: { mime_type: 'application/pdf', data: pdf } }]
          : [{ text: `${prompt}

O texto abaixo foi extraído do PDF (as colunas de cada linha estão separadas por espaços):

${textoPdf}` }],
      }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    });
    let corpo: any = {};
    let ok = false;
    for (const modelo of modelos) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave },
        body: pedido,
      });
      corpo = await r.json().catch(() => ({}));
      if (r.ok) { ok = true; break; }
      if (![404, 429, 500, 503].includes(r.status)) break;
    }
    if (!ok) return resposta({ erro: `Gemini: ${corpo?.error?.message || 'indisponível agora, tente de novo em instantes'}` }, 502);

    const texto = (corpo?.candidates?.[0]?.content?.parts || []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || '').join('');
    let lido: { conta?: string; total?: unknown; vencimento?: unknown; lancamentos?: unknown[] };
    try {
      lido = JSON.parse(texto.replace(/```json|```/g, '').trim());
    } catch {
      return resposta({ erro: 'A IA não devolveu uma lista legível. Tente de novo.' }, 502);
    }

    // 4) Limpa e valida
    const lancamentos = (Array.isArray(lido.lancamentos) ? lido.lancamentos : [])
      .map((l: any) => ({
        data: String(l?.data || '').slice(0, 10),
        descricao: String(l?.descricao || '').replace(/\s+/g, ' ').trim() || 'Sem descrição',
        valor: Number(l?.valor),
      }))
      .filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.data) && Number.isFinite(l.valor) && l.valor !== 0);

    const total = Number(lido.total);
    const vencimento = /^\d{4}-\d{2}-\d{2}$/.test(String(lido.vencimento || '')) ? String(lido.vencimento) : null;
    return resposta({ conta: String(lido.conta || ''), total: Number.isFinite(total) && total > 0 ? total : null, vencimento, lancamentos });
  } catch (err) {
    return resposta({ erro: `Falha ao ler o PDF: ${(err as Error).message}` }, 500);
  }
});
