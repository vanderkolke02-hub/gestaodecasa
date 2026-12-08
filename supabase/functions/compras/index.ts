// ============================================================================
// HOME CENTER — Edge Function "compras"
// 1) acao "lista": transforma o que a pessoa escreveu ("2kg de arroz, leite e pão")
//    em itens da lista de compras, já separados por seção do mercado (Gemini).
// 2) acao "nota": abre o link do QR Code da NFC-e (site da SEFAZ) e devolve o
//    mercado, a data, o total e cada produto com quantidade e preço.
// 3) acao "nomes": arruma os nomes abreviados da nota ("LEITE INTEG ITALAC 1L")
//    em nome legível + produto genérico + seção do mercado (Gemini).
// Nada é gravado aqui: o app mostra o resultado e a pessoa confirma.
//
// Segredos (Supabase → Edge Functions → Secrets) — os mesmos da "ler-pdf":
//   GEMINI_API_KEY  — chave do Google AI Studio
//   GEMINI_MODEL    — opcional
// Só membros de uma família do Home Center conseguem usar.
// ============================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SECOES = ['hortifruti', 'carnes', 'frios', 'padaria', 'mercearia', 'bebidas', 'limpeza', 'higiene', 'pet', 'bebe', 'outros'];

const PROMPT_LISTA = `Você organiza a LISTA DE COMPRAS de uma casa brasileira.
Transforme o texto da pessoa em itens. Responda APENAS com JSON:
{"itens":[{"nome":"Arroz","qtd":"5 kg","categoria":"mercearia"}]}
Regras:
- nome: o produto, curto, com inicial maiúscula, sem a quantidade (ex.: "Leite integral", "Pão francês").
- qtd: a quantidade com unidade se a pessoa disse (ex.: "2", "1 kg", "6 un", "2 pacotes"); senão "".
- categoria: uma destas: ${SECOES.join(', ')}.
  hortifruti = frutas, verduras, legumes, ovos; carnes = carnes, frango, peixe; frios = queijos, presunto, iogurte, leite, manteiga;
  padaria = pães, bolos; mercearia = grãos, massas, enlatados, temperos, café, açúcar, óleo, biscoitos;
  bebidas = sucos, refrigerante, água, cerveja, vinho; limpeza = produtos de limpeza, papel toalha, saco de lixo;
  higiene = papel higiênico, sabonete, shampoo, pasta de dente; pet = ração e itens de pet; bebe = fralda e itens de bebê.
- Um item por produto. Ignore palavras que não são produtos ("comprar", "preciso de", "por favor").`;

const PROMPT_NOTA = `Você lê a página de consulta de uma NOTA FISCAL DE CONSUMIDOR (NFC-e) brasileira.
Responda APENAS com JSON:
{"mercado":"NOME DO ESTABELECIMENTO","cnpj":"00.000.000/0000-00","data":"AAAA-MM-DD","total":123.45,"itens":[{"nome":"PRODUTO","qtd":1,"unidade":"UN","valorUnit":9.99,"valorTotal":9.99}]}
Regras:
- total: o valor PAGO (após descontos), número com ponto.
- itens: TODOS os produtos, na ordem. qtd pode ter decimais (ex.: 0.512 para kg). valores com ponto.
- data: data de emissão.
- Se algo não aparecer, use null.`;

const PROMPT_NOMES = `Você recebe descrições de produtos como aparecem em NOTAS FISCAIS de supermercado brasileiras (abreviadas, em maiúsculas).
Para CADA uma, na MESMA ORDEM, responda APENAS com JSON:
{"itens":[{"nome":"Leite integral Italac 1 L","produto":"Leite integral","marca":"Italac","categoria":"frios"}]}
Regras:
- nome: por extenso e legível, em português com acentos, com a marca (inicial maiúscula) e o tamanho no fim ("500 g", "1 kg", "2 L", "350 ml"). Ex.: "BISC RECH TRAKINAS MOR 126G" → "Biscoito recheado Trakinas morango 126 g".
- produto: o tipo genérico, sem marca nem tamanho, como alguém escreveria numa lista de compras. Ex.: "Biscoito recheado", "Leite integral", "Papel higiênico".
- marca: só a marca (ex.: "Italac", "Sadia", "Nestlé", "Poços de Caldas"); "" se não houver (ex.: frutas a granel).
- categoria: uma destas: ${SECOES.join(', ')}.
- Exatamente um item por descrição recebida, mesma quantidade e mesma ordem. Se não entender, repita a descrição com inicial maiúscula.`;

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

async function perguntarGemini(prompt: string, texto: string) {
  const chave = Deno.env.get('GEMINI_API_KEY');
  if (!chave) throw new Error('A chave do Gemini ainda não foi configurada no Supabase.');
  const preferido = Deno.env.get('GEMINI_MODEL');
  const modelos = [...new Set([preferido, 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))] as string[];
  const pedido = JSON.stringify({
    contents: [{ parts: [{ text: `${prompt}\n\n---\n${texto}` }] }],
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
  if (!ok) throw new Error(`Gemini: ${corpo?.error?.message || 'indisponível agora, tente de novo em instantes'}`);
  const saida = (corpo?.candidates?.[0]?.content?.parts || []).filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text || '').join('');
  try {
    return JSON.parse(saida.replace(/```json|```/g, '').trim());
  } catch {
    throw new Error('A IA não devolveu uma resposta legível. Tente de novo.');
  }
}

/* ---------------------------------------------------------------- NFC-e -- */

const ENTIDADES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ordm: 'º', ordf: 'ª', deg: '°' };
const ACENTOS: Record<string, string> = { acute: '́', grave: '̀', tilde: '̃', circ: '̂', cedil: '̧', uml: '̈' };
const entidade = (nome: string) => {
  if (ENTIDADES[nome.toLowerCase()] !== undefined) return ENTIDADES[nome.toLowerCase()];
  const m = /^([a-zA-Z])(acute|grave|tilde|circ|cedil|uml)$/.exec(nome); // &Eacute; &atilde; &ccedil; ...
  return m ? (m[1] + ACENTOS[m[2]]).normalize('NFC') : null;
};
const limparHtml = (s: string) => s
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCharCode(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return entidade(e) ?? m;
  })
  .replace(/\s+/g, ' ')
  .trim();
const numeroBr = (s: string | undefined) => {
  const n = Number(String(s || '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** Só sites oficiais da SEFAZ (gov.br) — o link vem de um QR Code, então não confiamos em qualquer endereço. */
function urlPermitida(texto: string) {
  try {
    // Alguns QR Codes trazem o endereço sem "http://" (ex.: Ceará)
    const t = String(texto || '').trim();
    const u = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (!/(^|\.)gov\.br$/i.test(u.hostname)) return null;
    return u;
  } catch {
    return null;
  }
}

async function baixarPagina(url: URL) {
  const r = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Mobile Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`O site da SEFAZ respondeu ${r.status}.`);
  const final = urlPermitida(r.url) || url;
  const bytes = new Uint8Array(await r.arrayBuffer());
  const cabecalho = r.headers.get('content-type') || '';
  let charset = (/charset=([\w-]+)/i.exec(cabecalho) || [])[1] || '';
  if (!charset) {
    const cabeca = new TextDecoder('latin1').decode(bytes.slice(0, 3000));
    charset = (/charset=["']?([\w-]+)/i.exec(cabeca) || [])[1] || 'utf-8';
  }
  let html: string;
  try { html = new TextDecoder(charset.toLowerCase()).decode(bytes); } catch { html = new TextDecoder().decode(bytes); }
  return { html, url: final };
}

/** Layout padrão do portal da NFC-e (usado pela maioria dos estados): leitura exata, sem IA. */
function lerLayoutPadrao(html: string) {
  const itens: { nome: string; qtd: number; unidade: string; valorUnit: number | null; valorTotal: number | null }[] = [];
  const blocos = html.split(/<tr[^>]*id=["']Item/i).slice(1);
  for (const bloco of blocos) {
    const pega = (classe: string) => {
      const m = new RegExp(`class=["'][^"']*\\b${classe}\\b[^"']*["'][^>]*>([\\s\\S]*?)</span>`, 'i').exec(bloco);
      return m ? limparHtml(m[1]) : '';
    };
    const nome = pega('txtTit');
    if (!nome) continue;
    const qtd = numeroBr(pega('Rqtd').replace(/qtde\.?:?/i, '')) || 1;
    const unidade = pega('RUN').replace(/UN:?\s*/i, '').trim() || 'UN';
    itens.push({ nome, qtd, unidade, valorUnit: numeroBr(pega('RvlUnit').replace(/vl\.?\s*unit\.?:?/i, '')), valorTotal: numeroBr(pega('valor')) });
  }
  if (!itens.length) return null;
  const texto = limparHtml(html);
  const mercado = (/id=["']u20["'][^>]*>([\s\S]*?)<\/div>/i.exec(html) || [])[1];
  const cnpj = (/CNPJ:?\s*([\d./-]{14,18})/i.exec(texto) || [])[1] || null;
  const total = numeroBr((/class=["'][^"']*totalNumb[^"']*txtMax[^"']*["'][^>]*>([\s\S]*?)</i.exec(html) || [])[1])
    ?? numeroBr((/Valor a pagar R\$:?\s*([\d.,]+)/i.exec(texto) || [])[1]);
  const emissao = /Emiss[ãa]o:?\s*(\d{2})\/(\d{2})\/(\d{4})/i.exec(texto);
  return {
    mercado: mercado ? limparHtml(mercado) : null,
    cnpj,
    data: emissao ? `${emissao[3]}-${emissao[2]}-${emissao[1]}` : null,
    total,
    itens,
  };
}

/**
 * Ceará: a página do QR (ShowNFCe.html) é montada no navegador; os dados vêm de uma
 * chamada da própria SEFAZ-CE que já devolve o HTML da nota (mesmo layout padrão).
 */
async function notaCeara(url: URL) {
  const p = decodeURIComponent(url.searchParams.get('p') || '').split('|');
  if (!/^\d{44}$/.test(p[0] || '')) return null;
  let corpo: Record<string, string>;
  let rota: string;
  if (p[1] === '3') {
    corpo = { chave_acesso: p[0], versao_qrcode: p[1], tipo_ambiente: p[2] };
    rota = 'qrcodev3';
  } else if (p[0].substring(34, 35) === '9') { // emitida em contingência
    corpo = { chave_acesso: p[0], versao_qrcode: p[1], tipo_ambiente: p[2], dia_data_emissao: p[3], valor_total_nfce: p[4], digVal: p[5], identificador_csc: p[6], codigo_hash: p[7] };
    rota = 'qrcodev2';
  } else {
    corpo = { chave_acesso: p[0], versao_qrcode: p[1], tipo_ambiente: p[2], identificador_csc: p[3], codigo_hash: p[4] };
    rota = 'qrcodev2';
  }
  const host = p[2] === '2' ? 'nfceh.sefaz.ce.gov.br' : 'nfce.sefaz.ce.gov.br';
  const r = await fetch(`http://${host}/nfce/api/notasFiscal/${rota}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/124 Mobile' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(20000),
  });
  const d = await r.json().catch(() => ({}));
  if (d?.erro) throw new Error(`SEFAZ-CE: ${limparHtml(String(d.erro))}`);
  return typeof d?.xml === 'string' && d.xml ? d.xml : null;
}

async function lerNota(link: string) {
  let url = urlPermitida(link);
  if (!url) throw new Error('Esse QR Code não é de uma nota fiscal (o link precisa ser do site da SEFAZ, .gov.br).');
  const chave = ((/p=(\d{44})/.exec(link) || /chNFe=(\d{44})/i.exec(link) || [])[1]) || null;

  if (/(^|\.)sefaz\.ce\.gov\.br$/i.test(url.hostname) && /ShowNFCe/i.test(url.pathname)) {
    const html = await notaCeara(url);
    const exata = html ? lerLayoutPadrao(html) : null;
    if (exata) return { ...exata, chave, url: url.toString(), leitura: 'site' };
  }

  let { html, url: final } = await baixarPagina(url);
  // Alguns estados mostram a nota dentro de um quadro (iframe) de outro site da SEFAZ
  for (let i = 0; i < 2 && !/id=["']Item/i.test(html); i++) {
    const quadro = /<iframe[^>]+src=["']([^"']+)["']/i.exec(html);
    const destino = quadro ? urlPermitida(new URL(quadro[1].replace(/&amp;/g, '&'), final).toString()) : null;
    if (!destino) break;
    ({ html, url: final } = await baixarPagina(destino));
  }

  const exata = lerLayoutPadrao(html);
  if (exata) return { ...exata, chave, url: url.toString(), leitura: 'site' };

  const texto = limparHtml(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')).slice(0, 60000);
  if (texto.length < 200 || /captcha/i.test(texto)) {
    throw new Error('O site da SEFAZ do seu estado não mostrou os itens para o servidor (pode pedir captcha). Tente de novo mais tarde.');
  }
  const lido = await perguntarGemini(PROMPT_NOTA, texto);
  return { ...lido, chave, url: url.toString(), leitura: 'ia' };
}

/* ---------------------------------------------------------------- Rotas -- */

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return resposta({ erro: 'Use POST.' }, 405);

  try {
    const auth = req.headers.get('Authorization') || '';
    const chavePublica = Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey') || '';
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, chavePublica, { global: { headers: { Authorization: auth } } });
    const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (!u?.user) return resposta({ erro: 'Faça login para usar.' }, 401);
    const { data: familia } = await sb.rpc('minha_familia');
    if (!familia) return resposta({ erro: 'Entre numa família para usar.' }, 403);

    const corpo = await req.json();

    if (corpo.acao === 'lista') {
      const texto = String(corpo.texto || '').trim();
      if (!texto) return resposta({ erro: 'Escreva o que quer comprar.' }, 400);
      if (texto.length > 4000) return resposta({ erro: 'Texto grande demais.' }, 413);
      const lido = await perguntarGemini(PROMPT_LISTA, texto);
      const itens = (Array.isArray(lido?.itens) ? lido.itens : [])
        .map((i: any) => ({
          nome: String(i?.nome || '').trim().slice(0, 80),
          qtd: String(i?.qtd || '').trim().slice(0, 30),
          categoria: SECOES.includes(i?.categoria) ? i.categoria : 'outros',
        }))
        .filter((i: { nome: string }) => i.nome);
      return resposta({ itens });
    }

    if (corpo.acao === 'nomes') {
      const nomes = (Array.isArray(corpo.nomes) ? corpo.nomes : []).map((x: unknown) => String(x || '').trim().slice(0, 120));
      if (!nomes.length) return resposta({ itens: [] });
      if (nomes.length > 300) return resposta({ erro: 'Produtos demais.' }, 413);
      const lido = await perguntarGemini(PROMPT_NOMES, nomes.map((n: string, i: number) => `${i + 1}. ${n}`).join('\n'));
      const itens = (Array.isArray(lido?.itens) ? lido.itens : []).map((i: any) => ({
        nome: String(i?.nome || '').trim().slice(0, 100),
        produto: String(i?.produto || '').trim().slice(0, 60),
        marca: String(i?.marca || '').trim().slice(0, 40),
        categoria: SECOES.includes(i?.categoria) ? i.categoria : 'outros',
      }));
      if (itens.length !== nomes.length) return resposta({ erro: 'A IA não devolveu todos os produtos.' }, 502);
      return resposta({ itens });
    }

    if (corpo.acao === 'nota') {
      const nota = await lerNota(String(corpo.url || '').trim());
      const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : null);
      const itens = (Array.isArray(nota.itens) ? nota.itens : []).map((i: any) => ({
        nome: String(i?.nome || '').replace(/\s+/g, ' ').trim().slice(0, 100),
        qtd: n(i?.qtd) || 1,
        unidade: String(i?.unidade || 'UN').trim().slice(0, 6),
        valorUnit: n(i?.valorUnit),
        valorTotal: n(i?.valorTotal),
      })).filter((i: { nome: string }) => i.nome);
      if (!itens.length) return resposta({ erro: 'Não encontrei os produtos nessa nota.' }, 422);
      return resposta({
        mercado: nota.mercado ? String(nota.mercado).trim() : null,
        cnpj: nota.cnpj || null,
        data: /^\d{4}-\d{2}-\d{2}$/.test(String(nota.data || '')) ? nota.data : null,
        total: n(nota.total),
        chave: nota.chave,
        url: nota.url,
        leitura: nota.leitura,
        itens,
      });
    }

    return resposta({ erro: 'Ação desconhecida.' }, 400);
  } catch (err) {
    return resposta({ erro: (err as Error).message || 'Falha inesperada.' }, 500);
  }
});
