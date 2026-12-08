/* ==========================================================================
   HOME CENTER — COMPRAS
   --------------------------------------------------------------------------
   • Lista de compras do casal: escreva do jeito que fala ("2 kg de arroz,
     leite e 12 ovos") e os itens entram separados por seção do mercado
     (com o login, a IA organiza; sem ele, um leitor simples no aparelho).
   • Nota fiscal (NFC-e) pelo QR Code: lê os produtos com quantidade e preço,
     guarda a compra, risca o que estava na lista e (se quiser) lança o total
     no Financeiro — ou liga a um lançamento que já veio da fatura.

   Dados → HC.store (lista, notas)  ·  IA/SEFAZ → Edge Function "compras"
   Depende de: js/hc-core.js (HC.util, HC.store, HC.ui)
   ========================================================================== */
(function () {
  'use strict';

  const HC = window.HC;
  if (!HC || !HC.store) {
    console.warn('Home Center: carregue js/hc-core.js antes de js/hc-compras.js.');
    return;
  }
  const { util, store, ui } = HC;
  const esc = util.esc;
  const brl = util.brl;

  const SECOES = [
    { id: 'hortifruti', nome: 'Hortifrúti', re: /fruta|banana|maca|laranja|limao|uva|mamao|melancia|abacaxi|morango|tomate|alface|cebola|alho|batata|cenoura|abobrinha|pepino|pimentao|brocolis|couve|cheiro|salsa|coentro|verdura|legume|ovo/ },
    { id: 'carnes', nome: 'Carnes e peixes', re: /carne|frango|peito|coxa|file|bife|patinho|alcatra|picanha|costela|linguica|salsicha|moida|peixe|tilapia|salmao|camarao|porco|bisteca/ },
    { id: 'frios', nome: 'Frios e laticínios', re: /leite|queijo|mussarela|presunto|peito de peru|iogurte|requeijao|manteiga|margarina|creme de leite|nata|coalhada/ },
    { id: 'padaria', nome: 'Padaria', re: /\bpao\b|paes|bisnaguinha|bolo|torrada|rosca|sonho/ },
    { id: 'mercearia', nome: 'Mercearia', re: /arroz|feijao|macarrao|massa|farinha|acucar|\bsal\b|oleo|azeite|cafe|achocolatado|biscoito|bolacha|molho|extrato|milho|ervilha|atum|sardinha|tempero|vinagre|aveia|granola|cereal|fuba|maionese|ketchup|mostarda|chocolate/ },
    { id: 'bebidas', nome: 'Bebidas', re: /suco|refri|refrigerante|agua|cerveja|vinho|cha\b|energetico|isotonico|coca/ },
    { id: 'limpeza', nome: 'Limpeza', re: /detergente|sabao|amaciante|desinfetante|agua sanitaria|cloro|esponja|alcool|multiuso|saco de lixo|lixo|papel toalha|vassoura|rodo|pano|limpa/ },
    { id: 'higiene', nome: 'Higiene', re: /papel higienico|sabonete|shampoo|xampu|condicionador|pasta de dente|creme dental|escova|desodorante|absorvente|fio dental|algodao|cotonete|barbear/ },
    { id: 'pet', nome: 'Pet', re: /racao|areia|petisco|sache|pet\b/ },
    { id: 'bebe', nome: 'Bebê', re: /fralda|lenco umedecido|mamadeira|chupeta/ },
    { id: 'outros', nome: 'Outros', re: null },
  ];
  const secao = (id) => SECOES.find((s) => s.id === id) || SECOES[SECOES.length - 1];

  const estado = { aba: 'lista', lendo: false };
  let ctx = null;
  let raiz = null;

  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const nomePerfil = (k) => (k === 'casal' ? 'Casal' : ctx.nomePerfil(k));
  const opcao = (valor, texto, sel) => `<option value="${esc(valor)}"${String(valor) === String(sel) ? ' selected' : ''}>${esc(texto)}</option>`;
  const naNuvem = () => Boolean(HC.nuvem && HC.nuvem.ativo && store.slotSessao);
  const nuvemSemTabelas = () => naNuvem() && HC.nuvem.tabelaDisponivel && !HC.nuvem.tabelaDisponivel('lista');
  const iaDisponivel = () => naNuvem();

  /* ------------------------------------------------------------------------
     LISTA: entender o que foi escrito
     ------------------------------------------------------------------------ */
  const UNIDADES = 'kg|g|gr|gramas?|l|lt|litros?|ml|un|und|unid(?:ades?)?|pct|pacotes?|cx|caixas?|d[uú]zias?|dz|latas?|garrafas?|fardos?|bandejas?|potes?|sacos?|rolos?';
  const RE_QTD_ANTES = new RegExp(`^(\\d+(?:[.,]\\d+)?|meia|meio|uma?|dois|duas|tr[eê]s)\\s*(${UNIDADES})?\\.?\\s+(?:de\\s+)?(.+)$`, 'i');
  const RE_QTD_DEPOIS = new RegExp(`^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*(${UNIDADES})?$`, 'i');
  const PALAVRAS_NUM = { meia: '1/2', meio: '1/2', um: '1', uma: '1', dois: '2', duas: '2', tres: '3', 'três': '3' };

  function categoriaDe(nome) {
    const n = util.norm(nome);
    const s = SECOES.find((x) => x.re && x.re.test(n));
    return s ? s.id : 'outros';
  }

  /** Leitor simples, sem IA: separa por vírgula, linha, ";" e " e ". */
  function entenderLocal(texto) {
    return String(texto || '')
      .split(/\n|;|,|\s+e\s+/i)
      .map((p) => p.trim().replace(/^[-•*]\s*/, '').replace(/^(?:comprar|preciso de|precisa de|falta|faltou|mais)\s+/i, '').replace(/[.!]+$/, ''))
      .filter(Boolean)
      .map((p) => {
        let nome = p;
        let qtd = '';
        let m = RE_QTD_ANTES.exec(p);
        if (m) {
          nome = m[3];
          qtd = [PALAVRAS_NUM[m[1].toLowerCase()] || m[1], m[2] || ''].join(' ').trim();
        } else if ((m = RE_QTD_DEPOIS.exec(p))) {
          nome = m[1];
          qtd = [m[2], m[3] || ''].join(' ').trim();
        }
        nome = nome.trim();
        nome = nome.charAt(0).toUpperCase() + nome.slice(1);
        return { nome, qtd, categoria: categoriaDe(nome) };
      })
      .filter((i) => i.nome.length > 1);
  }

  async function entenderComIA(texto) {
    const { data, error } = await HC.nuvem.cliente.functions.invoke('compras', { body: { acao: 'lista', texto } });
    if (error || !data || data.erro || !Array.isArray(data.itens)) throw new Error((data && data.erro) || 'IA indisponível');
    return data.itens;
  }

  async function adicionarTexto(texto, botao) {
    texto = String(texto || '').trim();
    if (!texto) { ctx.toast('Escreva o que precisa comprar.'); return false; }
    let itens = null;
    if (iaDisponivel()) {
      const rotulo = botao ? botao.innerHTML : '';
      if (botao) { botao.disabled = true; botao.textContent = 'Organizando…'; }
      try {
        itens = await entenderComIA(texto);
      } catch (err) {
        itens = null; // sem a função ou sem a IA agora: segue com o leitor local
      } finally {
        if (botao) { botao.disabled = false; botao.innerHTML = rotulo; }
      }
    }
    if (!itens || !itens.length) itens = entenderLocal(texto);
    if (!itens.length) { ctx.toast('Não entendi nenhum item. Separe por vírgula.'); return false; }

    const pendentes = store.lista(ctx.perfil).filter((x) => !x.comprado);
    let novos = 0;
    let atualizados = 0;
    store.emLote(() => {
      itens.forEach((it) => {
        const igual = pendentes.find((x) => util.norm(x.nome) === util.norm(it.nome));
        if (igual) {
          if (it.qtd && it.qtd !== igual.qtd) { store.salvarItemLista(Object.assign({}, igual, { qtd: it.qtd })); atualizados += 1; }
          return;
        }
        // Item que já foi comprado antes volta para a lista em vez de duplicar
        const antigo = store.lista(ctx.perfil).find((x) => x.comprado && util.norm(x.nome) === util.norm(it.nome));
        store.salvarItemLista(Object.assign({}, antigo || {}, {
          nome: it.nome, qtd: it.qtd, categoria: it.categoria || categoriaDe(it.nome), comprado: false, escopo: 'casal',
        }));
        novos += 1;
      });
    });
    ctx.toast(novos || atualizados
      ? `${plural(novos, 'item adicionado', 'itens adicionados')}${atualizados ? ` · ${plural(atualizados, 'atualizado', 'atualizados')}` : ''}.`
      : 'Esses itens já estavam na lista.');
    return true;
  }

  /* ------------------------------------------------------------------------
     PREÇOS: o último preço pago (das notas lidas)
     ------------------------------------------------------------------------ */
  const palavraChave = (nome) => util.norm(nome).split(' ').find((w) => w.length >= 3) || util.norm(nome);

  function casaCom(nomeLista, nomeNota) {
    const chave = palavraChave(nomeLista);
    if (!chave) return false;
    return new RegExp(`(^|\\s)${chave.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(util.norm(nomeNota));
  }

  /** Marca do produto: a que a IA devolveu ou, sem ela, a parte com inicial maiúscula depois do produto. */
  function marcaDe(i) {
    if (i.marca) return i.marca;
    const palavras = String(i.nome || '').replace(/\s+\d+(?:[.,]\d+)?\s*(?:kg|g|ml|l|un)\b.*$/i, '').split(' ').filter(Boolean);
    const prod = String(i.produto || '').split(' ').filter(Boolean);
    let k = 1;
    if (prod.length && prod.every((w, j) => util.norm(w) === util.norm(palavras[j] || ''))) k = prod.length;
    while (k < palavras.length && !/^[A-ZÀ-Ý]/.test(palavras[k])) k += 1;
    const marca = [];
    for (; k < palavras.length; k += 1) {
      const w = palavras[k];
      if (/^[A-ZÀ-Ý]/.test(w)) marca.push(w);
      else if (/^(de|da|do|dos|das|e)$/.test(w) && /^[A-ZÀ-Ý]/.test(palavras[k + 1] || '')) marca.push(w);
      else break;
    }
    return marca.slice(0, 3).join(' ');
  }

  /** Histórico de um item da lista nas notas: última compra (loja, marca, valor) e a marca mais comprada. */
  function historicoItem(nome) {
    const achados = [];
    store.notas(ctx.perfil).forEach((n) => n.itens.forEach((i) => achados.push({ n, i })));
    const exatos = achados.filter(({ i }) => i.produto && util.norm(i.produto) === util.norm(nome));
    const lista = (exatos.length ? exatos : achados.filter(({ i }) => casaCom(nome, i.produto || i.nome)))
      .sort((a, b) => b.n.data.localeCompare(a.n.data) || String(b.n.criadoEm).localeCompare(String(a.n.criadoEm)));
    if (!lista.length) return null;
    const { n, i } = lista[0];
    const contagem = new Map();
    lista.forEach((x) => { const m = marcaDe(x.i); if (m) contagem.set(m, (contagem.get(m) || 0) + 1); });
    const [maisMarca, vezes] = [...contagem.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    return {
      mercado: n.mercado, data: n.data, marca: marcaDe(i), valor: i.valorUnit || i.valorTotal, unidade: i.unidade,
      maisComprada: maisMarca, vezes, compras: lista.length,
    };
  }

  /* ------------------------------------------------------------------------
     NOMES DA NOTA: "LEITE INTEG ITALAC 1L" → "Leite integral Italac 1 L"
     Sem IA usa o dicionário abaixo; com IA (função "compras", acao "nomes") fica melhor.
     ------------------------------------------------------------------------ */
  const ABREV = {
    integ: 'integral', integr: 'integral', desn: 'desnatado', semidesn: 'semidesnatado', lact: 'lactose',
    refrig: 'refrigerante', refri: 'refrigerante', bisc: 'biscoito', biscoit: 'biscoito', rech: 'recheado', bolach: 'bolacha',
    choc: 'chocolate', chocol: 'chocolate', morang: 'morango', macarr: 'macarrão', macarrao: 'macarrão', espag: 'espaguete',
    parafus: 'parafuso', feij: 'feijão', feijao: 'feijão', carioc: 'carioca', parb: 'parboilizado', parbo: 'parboilizado',
    acuc: 'açúcar', acucar: 'açúcar', refin: 'refinado', crist: 'cristal', cafe: 'café', trad: 'tradicional', oleo: 'óleo',
    det: 'detergente', deterg: 'detergente', amac: 'amaciante', desinf: 'desinfetante', sab: 'sabão', sabao: 'sabão',
    sabon: 'sabonete', pap: 'papel', hig: 'higiênico', higien: 'higiênico', toalh: 'toalha', cr: 'creme', dent: 'dental',
    desod: 'desodorante', shamp: 'shampoo', cond: 'condicionador', qjo: 'queijo', qj: 'queijo', queij: 'queijo',
    mus: 'muçarela', muss: 'muçarela', mussarela: 'muçarela', mucarela: 'muçarela', pres: 'presunto', presunt: 'presunto',
    fgo: 'frango', frgo: 'frango', frang: 'frango', bov: 'bovina', sui: 'suína', ling: 'linguiça', linguica: 'linguiça',
    iog: 'iogurte', marg: 'margarina', mant: 'manteiga', req: 'requeijão', requeij: 'requeijão', requeijao: 'requeijão',
    cerv: 'cerveja', agua: 'água', min: 'mineral', tp: 'tipo', far: 'farinha', trig: 'trigo', mand: 'mandioca',
    mol: 'molho', tom: 'tomate', tomat: 'tomate', ext: 'extrato', achoc: 'achocolatado', bat: 'batata', ceb: 'cebola',
    pao: 'pão', limao: 'limão', mamao: 'mamão', file: 'filé', acem: 'acém', cha: 'chá', po: 'pó', sach: 'sachê', sache: 'sachê',
    racao: 'ração', salg: 'salgadinho', temp: 'tempero', maion: 'maionese', torr: 'torrada', marac: 'maracujá',
    maracuja: 'maracujá', abac: 'abacaxi', melanc: 'melancia', laranj: 'laranja', pct: 'pacote', lav: 'lava',
    roup: 'roupa', louc: 'louça', liq: 'líquido', liquido: 'líquido', conc: 'concentrado', nat: 'natural', fat: 'fatiado',
    fatiad: 'fatiado', congel: 'congelado', resf: 'resfriado', temperad: 'temperado', ovos: 'ovos', ovo: 'ovo',
    'c/': 'com', 's/': 'sem', fatiado: 'fatiado', prata: 'prata', neutro: 'neutro', dupla: 'dupla', fl: 'folha',
    folha: 'folha', osso: 'osso', light: 'light', diet: 'diet', morango: 'morango', uva: 'uva', laranja: 'laranja',
    moida: 'moída', moido: 'moído', ralado: 'ralado', inteiro: 'inteiro', carioca: 'carioca', preto: 'preto', branco: 'branco',
    soja: 'soja', original: 'original', extra: 'extra', forte: 'forte', mor: 'morango', baun: 'baunilha', coco: 'coco', 'zero': 'zero', 'gas': 'gás', 'pó': 'pó', vd: 'vidro', pet: 'pet', lata: 'lata', lt: 'lata',
  };
  const PALAVRAS_COMUNS = /^(de|da|do|das|dos|com|sem|e|em|para|a|o)$/;
  const UNID_TAM = { kg: 'kg', g: 'g', gr: 'g', grs: 'g', ml: 'ml', l: 'L', lt: 'L', lts: 'L', un: 'un', und: 'un' };

  /** Arruma o nome sem IA: abreviações por extenso, tamanhos legíveis, marca com inicial maiúscula. */
  function normalizarLocal(original) {
    const bruto = String(original || '').replace(/\s+/g, ' ').trim();
    const partes = bruto.replace(/([a-z])\.(?=[a-z])/gi, '$1 ').replace(/(^|\s)([sc])\/\s*(?=\w)/gi, '$1$2/ ').replace(/(\d)\s*(kg|grs?|g|ml|lts?|l|und?)\b\.?/gi, '$1$2').split(' ');
    const saida = [];
    const generico = [];
    let fimGenerico = false;
    partes.forEach((p, idx) => {
      const limpo = p.replace(/[.,;:]+$/, '');
      const chave = util.norm(limpo);
      if (!chave) return;
      const tam = /^(\d+(?:[.,]\d+)?)(kg|grs?|g|ml|lts?|l|und?)$/i.exec(limpo);
      if (tam) { saida.push(`${tam[1].replace('.', ',')} ${UNID_TAM[tam[2].toLowerCase()] || tam[2].toLowerCase()}`); fimGenerico = true; return; }
      if (/^\d/.test(limpo)) { saida.push(limpo.toLowerCase()); fimGenerico = true; return; }
      if (/^(un|und|unid|kg|cx|pc|pct)$/i.test(limpo) && idx === partes.length - 1) return;
      const extenso = ABREV[chave] || ABREV[limpo.toLowerCase()];
      if (extenso !== undefined) {
        if (extenso) { saida.push(extenso); if (!fimGenerico) generico.push(extenso); }
        return;
      }
      if (PALAVRAS_COMUNS.test(chave)) { saida.push(chave); if (!fimGenerico) generico.push(chave); return; }
      // Palavra que é produto conhecido (das seções do mercado) fica minúscula; o resto (marca) com inicial maiúscula
      const conhecida = chave.length > 2 && SECOES.some((x) => x.re && x.re.test(chave));
      if (conhecida) { saida.push(limpo.toLowerCase()); if (!fimGenerico) generico.push(limpo.toLowerCase()); return; }
      fimGenerico = fimGenerico || generico.length > 0;
      saida.push(limpo.length <= 3 && !/[aeiou]/i.test(limpo) ? limpo.toUpperCase() : limpo.charAt(0).toUpperCase() + limpo.slice(1).toLowerCase());
      if (!generico.length) generico.push(limpo.toLowerCase());
    });
    const maiuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);
    const nome = maiuscula(saida.join(' ').trim()) || bruto;
    let produto = generico.filter((w, i, a) => !(PALAVRAS_COMUNS.test(w) && i === a.length - 1)).slice(0, 3).join(' ');
    produto = maiuscula(produto || nome.split(' ').slice(0, 2).join(' '));
    const catProduto = categoriaDe(produto);
    return { nome, produto, categoria: catProduto !== 'outros' ? catProduto : categoriaDe(nome) };
  }

  async function nomesComIA(originais) {
    const { data, error } = await HC.nuvem.cliente.functions.invoke('compras', { body: { acao: 'nomes', nomes: originais } });
    if (error || !data || data.erro || !Array.isArray(data.itens) || data.itens.length !== originais.length) throw new Error('sem IA');
    return data.itens;
  }

  /** Devolve os itens com nome arrumado, produto genérico e seção; o nome da nota fica em "original". */
  async function arrumarNomes(itens) {
    const originais = itens.map((i) => i.original || i.nome);
    let ia = null;
    if (iaDisponivel() && originais.length) {
      try { ia = await nomesComIA(originais); } catch (e) { ia = null; } // função antiga ou IA fora: usa o dicionário
    }
    return itens.map((i, k) => {
      const local = normalizarLocal(originais[k]);
      const r = ia && ia[k] && ia[k].nome ? ia[k] : local;
      return Object.assign({}, i, {
        original: originais[k], nome: String(r.nome).trim() || local.nome,
        produto: String(r.produto || local.produto).trim(), marca: String((ia && ia[k] && ia[k].marca) || '').trim(), categoria: SECOES.some((x) => x.id === r.categoria) ? r.categoria : local.categoria,
      });
    });
  }

  /** "BOM VIZINHO DISTRIBUIDORA DE ALIM. LTDA" → "Bom Vizinho Distribuidora de Alim." */
  function nomeLoja(bruto) {
    const t = String(bruto || '').replace(/\s+/g, ' ').trim()
      .replace(/[\s,.-]+(ltda|me|epp|eireli|s\/?a|s\.a\.?)\.?$/i, '').trim();
    if (!t || t !== t.toUpperCase()) return t || 'Compra';
    return t.toLowerCase().split(' ').map((w, i) => (i && PALAVRAS_COMUNS.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
  }

  /* ------------------------------------------------------------------------
     COMPARATIVO: o mesmo produto em lojas diferentes (último preço de cada loja)
     ------------------------------------------------------------------------ */
  const chaveLoja = (n) => (n.cnpj ? String(n.cnpj).replace(/\D/g, '') : util.norm(n.mercado));
  const chaveProduto = (i) => util.norm(i.nome);

  function precosPorLoja(filtro) {
    const grupos = new Map();
    store.notas(ctx.perfil).forEach((n) => n.itens.forEach((i) => {
      if (filtro && !filtro(i)) return;
      const k = chaveProduto(i);
      if (!grupos.has(k)) grupos.set(k, { nome: i.nome, produto: i.produto, lojas: new Map() });
      const g = grupos.get(k);
      const kl = chaveLoja(n);
      const atual = g.lojas.get(kl);
      if (!atual || n.data > atual.data) g.lojas.set(kl, { mercado: n.mercado, data: n.data, valor: i.valorUnit || i.valorTotal, unidade: i.unidade });
    }));
    return [...grupos.values()].map((g) => Object.assign(g, { lojas: [...g.lojas.values()].sort((a, b) => a.valor - b.valor) }));
  }

  function comparativo() {
    return precosPorLoja().filter((g) => g.lojas.length >= 2)
      .map((g) => Object.assign(g, { economia: g.lojas[g.lojas.length - 1].valor - g.lojas[0].valor }))
      .sort((a, b) => b.economia - a.economia);
  }

  /** Menor último preço entre as lojas, para o item da lista (só se houver mais de uma loja). */
  function menorPreco(nome) {
    const grupos = precosPorLoja((i) => casaCom(nome, i.nome) || (i.produto && util.norm(i.produto) === util.norm(nome)));
    const lojas = new Map();
    grupos.forEach((g) => g.lojas.forEach((l) => { const k = util.norm(l.mercado); if (!lojas.has(k) || l.valor < lojas.get(k).valor) lojas.set(k, l); }));
    const todas = [...lojas.values()].sort((a, b) => a.valor - b.valor);
    return todas.length >= 2 ? todas[0] : null;
  }

  function htmlComparativo() {
    const lista = comparativo();
    const lojas = new Set(store.notas(ctx.perfil).map(chaveLoja));
    if (lojas.size < 2) return '';
    if (!lista.length) {
      return `<section class="hc-panel p-4 text-xs text-white/55">Comparar lojas: ainda não há o mesmo produto em notas de lojas diferentes.</section>`;
    }
    // Placar: em quantos produtos cada loja foi a mais barata
    const placar = new Map();
    lista.forEach((g) => placar.set(g.lojas[0].mercado, (placar.get(g.lojas[0].mercado) || 0) + 1));
    const unidade = (l) => (l.unidade && l.unidade !== 'UN' ? `<span class="text-white/45">/${esc(l.unidade.toLowerCase())}</span>` : '');
    return `
      <section class="hc-panel p-4 sm:p-5">
        <div class="px-1">
          <h3 class="text-sm font-semibold text-white">Comparar lojas</h3>
          <p class="text-[11px] text-white/50">${plural(lista.length, 'produto comprado', 'produtos comprados')} em mais de uma loja (último preço de cada). Mais barata em mais itens: ${[...placar.entries()].sort((a, b) => b[1] - a[1]).map(([m, n]) => `<b class="text-white/80">${esc(m)}</b> (${n})`).join(' · ')}</p>
        </div>
        <div class="mt-2 divide-y divide-white/[0.05]">
          ${lista.slice(0, 40).map((g) => `
            <div class="px-1 py-2">
              <div class="text-[13px] text-white truncate">${esc(g.nome)}</div>
              <div class="mt-1 space-y-0.5">
                ${g.lojas.map((l, k) => `
                  <div class="flex items-center gap-2 text-[12px]">
                    <span class="min-w-0 flex-1 truncate ${k ? 'text-white/55' : 'text-emerald-300'}">${k ? '' : '✓ '}${esc(l.mercado)} <span class="text-white/35">· ${util.fmtData(l.data)}</span></span>
                    <span class="hc-money shrink-0 ${k ? 'text-white/70' : 'text-emerald-300'}">${brl(l.valor)}${unidade(l)}</span>
                    <span class="w-14 text-right shrink-0 text-[11px] ${k ? 'text-rose-300/80' : 'text-white/30'}">${k ? `+${Math.round(((l.valor - g.lojas[0].valor) / Math.max(1, g.lojas[0].valor)) * 100)}%` : 'menor'}</span>
                  </div>`).join('')}
              </div>
            </div>`).join('')}
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------------
     TELA
     ------------------------------------------------------------------------ */
  function render(entrada) {
    const vp = ctx.viewport;
    const rolagem = vp.scrollTop;
    vp.innerHTML = `<div id="compras-root" class="${entrada ? 'module-enter ' : ''}space-y-4">${htmlCabecalho()}${htmlAviso()}${estado.aba === 'notas' ? htmlNotas() : htmlLista()}</div>`;
    raiz = vp.querySelector('#compras-root');
    raiz.addEventListener('click', aoClicar);
    raiz.addEventListener('change', aoMudar);
    raiz.addEventListener('submit', aoEnviar);
    vp.scrollTop = entrada ? 0 : rolagem;
  }

  function htmlCabecalho() {
    const pend = store.lista(ctx.perfil).filter((x) => !x.comprado).length;
    const abas = [['lista', 'Lista de compras', pend], ['notas', 'Notas e preços', 0]];
    return `
      <div class="hc-panel p-2 sm:p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div class="hc-tabs" role="tablist" aria-label="Seções de Compras">
          ${abas.map(([id, nome, n]) => `
            <button type="button" role="tab" class="hc-tab" aria-selected="${id === estado.aba}" data-acao="aba" data-valor="${id}">
              ${esc(nome)}${n ? `<span class="hc-tab-badge">${n > 99 ? '99+' : n}</span>` : ''}
            </button>`).join('')}
        </div>
        <button type="button" class="hc-btn hc-btn-accent" data-acao="ler-nota">${ui.icone('qr')} Ler nota (QR Code)</button>
      </div>`;
  }

  function htmlAviso() {
    if (!nuvemSemTabelas()) return '';
    return `
      <div class="hc-panel p-4 border border-amber-400/30 bg-amber-400/[0.06] text-xs text-amber-100 leading-relaxed">
        <b>Falta um passo no Supabase:</b> rode o arquivo <code>supabase/migracao-compras.sql</code> no SQL Editor.
        Até lá, a lista e as notas ficam só nesta tela e somem ao recarregar.
      </div>`;
  }

  function htmlLista() {
    const todos = store.lista(ctx.perfil);
    const pendentes = todos.filter((x) => !x.comprado);
    const comprados = todos.filter((x) => x.comprado).sort((a, b) => String(b.compradoEm).localeCompare(String(a.compradoEm)));
    const grupos = SECOES.map((s) => ({ s, itens: pendentes.filter((x) => secao(x.categoria).id === s.id).sort((a, b) => a.nome.localeCompare(b.nome)) }))
      .filter((g) => g.itens.length);

    const linha = (it) => {
      const h = historicoItem(it.nome);
      const menor = h && !it.comprado ? menorPreco(it.nome) : null;
      const un = h && h.unidade && h.unidade !== 'UN' ? `/${esc(h.unidade.toLowerCase())}` : '';
      const rot = (t) => `<span class="text-white/35">${t}:</span>`;
      const info = h ? `
        <span class="block text-[11px] ${it.comprado ? 'text-white/35' : 'text-white/55'} leading-snug mt-0.5">
          ${rot('Local')} ${esc(h.mercado)} · ${h.marca ? `${rot('Marca')} ${esc(h.marca)} · ` : ''}${rot('Valor')} <span class="hc-money">${brl(h.valor)}</span>${un}
          ${h.compras > 1 && h.maisComprada ? `<br>${rot('Mais comprada')} ${esc(h.maisComprada)} (${h.vezes}×)` : ''}${menor && util.norm(menor.mercado) !== util.norm(h.mercado) && menor.valor < h.valor ? ` · <span class="text-emerald-300">menor: ${brl(menor.valor)} em ${esc(menor.mercado)}</span>` : ''}
        </span>` : '';
      return `
        <div class="hc-row px-2 py-1.5">
          <label class="flex items-center gap-3 min-w-0 flex-1 cursor-pointer py-1">
            <input type="checkbox" class="hc-check" data-item="${esc(it.id)}"${it.comprado ? ' checked' : ''} aria-label="${it.comprado ? 'Voltar para a lista' : 'Marcar como comprado'}: ${esc(it.nome)}">
            <span class="min-w-0">
              <span class="block text-[13.5px] ${it.comprado ? 'text-white/40 line-through' : 'text-white'} truncate">${esc(it.nome)}${it.qtd ? ` <span class="text-white/50 text-[12px]">· ${esc(it.qtd)}</span>` : ''}</span>
              ${info}
            </span>
          </label>
          <button type="button" class="hc-icon-btn" data-acao="remover-item" data-id="${esc(it.id)}" aria-label="Tirar ${esc(it.nome)} da lista">${ui.icone('x', 'w-3.5 h-3.5')}</button>
        </div>`;
    };

    return `
      <section class="hc-panel p-4 sm:p-5">
        <form id="compras-add" class="flex flex-col sm:flex-row gap-2" autocomplete="off">
          <label class="flex-1">
            <span class="sr-only">O que precisa comprar</span>
            <input class="hc-field" name="texto" placeholder="Ex.: 2 kg de arroz, leite, 12 ovos e detergente" data-foco>
          </label>
          <button type="submit" class="hc-btn hc-btn-accent">${ui.icone(iaDisponivel() ? 'brilho' : 'mais')} Adicionar</button>
        </form>
        <p class="text-[11px] text-white/45 mt-2">Escreva vários de uma vez, separados por vírgula ou "e". ${iaDisponivel() ? 'A IA separa por seção do mercado.' : 'Com o login na nuvem, a IA organiza melhor.'} A lista é do casal: aparece na hora para os dois.</p>
      </section>

      ${pendentes.length ? `
        <section class="hc-panel p-4 sm:p-5">
          <div class="flex items-center justify-between gap-2 px-1 mb-1">
            <h3 class="text-sm font-semibold text-white">${plural(pendentes.length, 'item para comprar', 'itens para comprar')}</h3>
          </div>
          ${grupos.map((g) => `
            <div class="mt-3">
              <div class="text-[11px] uppercase tracking-wider text-white/45 px-2 mb-1">${esc(g.s.nome)}</div>
              <div class="divide-y divide-white/[0.05]">${g.itens.map(linha).join('')}</div>
            </div>`).join('')}
        </section>` : `
        <section class="hc-panel p-6 text-center">
          <div class="inline-flex hc-accent-text mb-2">${ui.icone('carrinho', 'w-7 h-7')}</div>
          <p class="text-sm text-white/75">A lista está vazia.</p>
          <p class="text-xs text-white/45 mt-1">Escreva acima o que precisa, ou leia a nota de uma compra para ver os preços.</p>
        </section>`}

      ${comprados.length ? `
        <section class="hc-panel p-4 sm:p-5">
          <div class="flex flex-wrap items-center justify-between gap-2 px-1 mb-1">
            <h3 class="text-sm font-semibold text-white/80">No carrinho (${comprados.length})</h3>
            <button type="button" class="hc-btn hc-btn-sm" data-acao="limpar-comprados">${ui.icone('lixo', 'w-3.5 h-3.5')} Limpar comprados</button>
          </div>
          <div class="divide-y divide-white/[0.05]">${comprados.slice(0, 60).map(linha).join('')}</div>
        </section>` : ''}`;
  }

  function htmlNotas() {
    const notas = store.notas(ctx.perfil).slice().sort((a, b) => b.data.localeCompare(a.data) || String(b.criadoEm).localeCompare(String(a.criadoEm)));
    if (!notas.length) {
      return `
        <section class="hc-panel p-6 sm:p-8">
          <div class="max-w-2xl">
            <h2 class="text-lg font-bold text-white">Leia a nota fiscal da compra</h2>
            <p class="text-sm text-white/65 mt-2 leading-relaxed">Aponte a câmera para o QR Code no rodapé do cupom (NFC-e). O Home Center busca a nota no site da SEFAZ e mostra cada produto com quantidade e preço. Daí ele risca o que estava na lista, guarda os preços para comparar depois e, se você quiser, lança o total no Financeiro.</p>
            <button type="button" class="hc-btn hc-btn-accent !py-2.5 mt-5" data-acao="ler-nota">${ui.icone('qr')} Ler QR Code da nota</button>
          </div>
        </section>`;
    }
    const mes = util.mesAtual();
    const doMes = notas.filter((n) => n.data.startsWith(mes));
    return `
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div class="hc-panel p-4"><div class="text-xs text-white/55">Gasto em notas no mês</div><div class="text-2xl font-bold text-white mt-1 hc-money">${brl(doMes.reduce((s, n) => s + n.total, 0))}</div><div class="text-[11px] text-white/45 mt-1">${plural(doMes.length, 'nota', 'notas')} em ${esc(util.nomeMes(mes))}</div></div>
        <div class="hc-panel p-4"><div class="text-xs text-white/55">Notas guardadas</div><div class="text-2xl font-bold text-white mt-1">${notas.length}</div><div class="text-[11px] text-white/45 mt-1">${plural(notas.reduce((s, n) => s + n.itens.length, 0), 'produto com preço', 'produtos com preço')}</div></div>
        <form id="compras-preco" class="hc-panel p-4" autocomplete="off">
          <label class="text-xs text-white/55" for="compras-busca-preco">Quanto custou?</label>
          <input id="compras-busca-preco" class="hc-field mt-1.5 !py-1.5" name="busca" placeholder="Ex.: café, leite, arroz">
        </form>
      </div>
      <div id="compras-precos"></div>
      ${htmlComparativo()}
      <section class="hc-panel p-3 sm:p-4">
        <div class="divide-y divide-white/[0.05]">
          ${notas.map((n) => {
            const tx = n.transacaoId ? store.transacao(n.transacaoId) : null;
            return `
              <button type="button" class="hc-row w-full text-left px-2 py-2.5" data-acao="ver-nota" data-id="${esc(n.id)}">
                <span class="hc-row-ico is-despesa">${ui.icone('recibo')}</span>
                <span class="min-w-0 flex-1">
                  <span class="block text-[13.5px] font-medium text-white truncate">${esc(n.mercado)}</span>
                  <span class="block text-[11px] text-white/50 truncate">${util.fmtData(n.data)} · ${plural(n.itens.length, 'produto', 'produtos')}${tx ? ' · no Financeiro' : ''}${n.escopo !== 'casal' ? ` · ${esc(nomePerfil(n.escopo))}` : ''}</span>
                </span>
                <span class="text-[13.5px] text-white hc-money shrink-0">${brl(n.total)}</span>
              </button>`;
          }).join('')}
        </div>
      </section>`;
  }

  function htmlBuscaPreco(termo) {
    const t = util.norm(termo);
    if (t.length < 2) return '';
    const achados = [];
    store.notas(ctx.perfil).forEach((n) => n.itens.forEach((i) => { if (util.norm(i.nome).includes(t)) achados.push({ i, n }); }));
    achados.sort((a, b) => b.n.data.localeCompare(a.n.data));
    if (!achados.length) return `<div class="hc-panel p-4 text-xs text-white/55">Nenhum produto com "${esc(termo)}" nas notas guardadas.</div>`;
    return `
      <section class="hc-panel p-4">
        <h3 class="text-sm font-semibold text-white px-1">Preços de "${esc(termo)}"</h3>
        <div class="mt-2 divide-y divide-white/[0.05]">
          ${achados.slice(0, 30).map(({ i, n }) => `
            <div class="flex items-center gap-3 px-1 py-2 text-[12.5px]">
              <span class="min-w-0 flex-1"><span class="block text-white truncate">${esc(i.nome)}</span><span class="block text-[11px] text-white/45">${esc(n.mercado)} · ${util.fmtData(n.data)}</span></span>
              <span class="text-right shrink-0"><span class="block text-white hc-money">${brl(i.valorUnit || i.valorTotal)}${i.unidade !== 'UN' ? `<span class="text-white/45">/${esc(i.unidade.toLowerCase())}</span>` : ''}</span><span class="block text-[11px] text-white/45">${String(i.qtd).replace('.', ',')} ${esc(i.unidade.toLowerCase())}</span></span>
            </div>`).join('')}
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------------
     QR CODE: câmera, foto ou link colado
     ------------------------------------------------------------------------ */
  let jsQRPromessa = null;
  function carregarJsQR() {
    if (window.jsQR) return Promise.resolve(window.jsQR);
    if (!jsQRPromessa) {
      jsQRPromessa = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
        s.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error('Leitor de QR indisponível.')));
        s.onerror = () => { jsQRPromessa = null; reject(new Error('Não consegui carregar o leitor de QR. Confira a internet.')); };
        document.head.appendChild(s);
      });
    }
    return jsQRPromessa;
  }

  let detectorNativo;
  async function detectorQR() {
    if (detectorNativo !== undefined) return detectorNativo;
    detectorNativo = null;
    try {
      if ('BarcodeDetector' in window) {
        const formatos = await window.BarcodeDetector.getSupportedFormats();
        if (formatos.includes('qr_code')) detectorNativo = new window.BarcodeDetector({ formats: ['qr_code'] });
      }
    } catch (err) { detectorNativo = null; }
    return detectorNativo;
  }

  /** Lê o QR de uma imagem/vídeo/canvas. Devolve o texto ou null. */
  async function decodificar(fonte, largura, altura, canvas) {
    const nativo = await detectorQR();
    if (nativo) {
      try {
        const r = await nativo.detect(fonte);
        if (r && r[0] && r[0].rawValue) return r[0].rawValue;
        return null;
      } catch (err) { /* cai no jsQR */ }
    }
    const jsQR = await carregarJsQR();
    const escala = Math.min(1, 1000 / Math.max(largura, altura));
    canvas.width = Math.round(largura * escala);
    canvas.height = Math.round(altura * escala);
    const c2 = canvas.getContext('2d', { willReadFrequently: true });
    c2.drawImage(fonte, 0, 0, canvas.width, canvas.height);
    const img = c2.getImageData(0, 0, canvas.width, canvas.height);
    const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
    return r && r.data ? r.data : null;
  }

  function abrirLeitorQR() {
    if (!naNuvem()) { ctx.toast('A leitura da nota funciona com o login na nuvem.'); return; }
    let fluxo = null;
    let ativo = true;
    const corpo = `
      <div class="space-y-4">
        <div class="relative rounded-2xl overflow-hidden bg-black/60 aspect-[4/3] flex items-center justify-center">
          <video class="w-full h-full object-cover" playsinline muted data-video></video>
          <div class="absolute inset-[18%] border-2 border-white/70 rounded-2xl pointer-events-none" aria-hidden="true"></div>
          <p class="absolute bottom-2 inset-x-0 text-center text-[11px] text-white/80" data-status>Abrindo a câmera…</p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label class="hc-btn justify-center cursor-pointer">
            ${ui.icone('camera')} Foto do QR Code
            <input type="file" accept="image/*" capture="environment" class="sr-only" data-foto>
          </label>
          <form class="flex gap-2" data-link>
            <input class="hc-field !py-1.5 flex-1" name="link" placeholder="Ou cole o link da nota" autocomplete="off">
            <button type="submit" class="hc-btn hc-btn-sm">Ler</button>
          </form>
        </div>
        <p class="text-[11px] text-white/45">O QR Code fica no rodapé do cupom fiscal. A nota é buscada no site da SEFAZ do seu estado.</p>
      </div>`;
    const { painel, fechar } = ui.modal({
      titulo: 'Ler nota fiscal',
      subtitulo: 'Aponte para o QR Code do cupom — a leitura é automática.',
      corpo,
      aoFechar: () => {
        ativo = false;
        if (fluxo) fluxo.getTracks().forEach((t) => t.stop());
      },
    });
    const video = painel.querySelector('[data-video]');
    const status = painel.querySelector('[data-status]');
    const canvas = document.createElement('canvas');

    const achou = (texto) => {
      if (!ativo) return;
      ativo = false;
      fechar();
      buscarNota(texto);
    };

    async function laco() {
      if (!ativo) return;
      if (video.readyState >= 2 && video.videoWidth) {
        try {
          const texto = await decodificar(video, video.videoWidth, video.videoHeight, canvas);
          if (texto) { achou(texto); return; }
        } catch (err) {
          status.textContent = err.message;
        }
      }
      setTimeout(laco, 280);
    }

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false })
        .then((s) => {
          if (!ativo) { s.getTracks().forEach((t) => t.stop()); return; }
          fluxo = s;
          video.srcObject = s;
          return video.play().then(() => { status.textContent = 'Procurando o QR Code…'; laco(); });
        })
        .catch(() => { status.textContent = 'Sem acesso à câmera — use a foto ou cole o link.'; });
    } else {
      status.textContent = 'Câmera indisponível aqui — use a foto ou cole o link.';
    }

    painel.querySelector('[data-foto]').addEventListener('change', async (e) => {
      const arq = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!arq) return;
      status.textContent = 'Lendo a foto…';
      try {
        const bitmap = await createImageBitmap(arq);
        const texto = await decodificar(bitmap, bitmap.width, bitmap.height, canvas);
        if (texto) achou(texto);
        else status.textContent = 'Não achei o QR Code na foto. Chegue mais perto e com luz.';
      } catch (err) {
        status.textContent = 'Não consegui abrir essa foto.';
      }
    });
    painel.querySelector('[data-link]').addEventListener('submit', (e) => {
      e.preventDefault();
      const link = e.target.elements.link.value.trim();
      if (link) achou(link);
    });
  }

  /* ------------------------------------------------------------------------
     NOTA: buscar, conferir e guardar
     ------------------------------------------------------------------------ */
  async function buscarNota(link) {
    if (estado.lendo) return;
    const chave = (/(\d{44})/.exec(link) || [])[1];
    const repetida = chave && store.notas(ctx.perfil).find((n) => n.chave === chave);
    if (repetida) { ctx.toast('Essa nota já foi lida.'); abrirNota(repetida.id); return; }
    estado.lendo = true;
    ctx.toast('Buscando a nota no site da SEFAZ…');
    try {
      const { data, error } = await HC.nuvem.cliente.functions.invoke('compras', { body: { acao: 'nota', url: link } });
      let msg = data && data.erro;
      if (error) {
        try { msg = (await error.context.json()).erro; } catch (e) { /* sem corpo */ }
        if (!msg && ((error.context && error.context.status === 404) || /not found|404/i.test(String(error.message)))) msg = 'A função "compras" ainda não foi instalada no Supabase.';
      }
      if (msg || error) throw new Error(msg || 'Não consegui ler a nota agora. Tente de novo.');
      data.itens = await arrumarNomes(data.itens || []);
      conferirNota(data);
    } catch (err) {
      ctx.toast(err.message);
    } finally {
      estado.lendo = false;
    }
  }

  const centavos = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) : 0);

  /** Lançamento do Financeiro que provavelmente é essa compra (mesmo valor, até 3 dias). */
  function lancamentoParecido(total, data) {
    const ligados = new Set(store.notas(ctx.perfil).map((n) => n.transacaoId).filter(Boolean));
    return store.transacoesVisiveis(ctx.perfil)
      .filter((t) => t.tipo === 'despesa' && t.valor === total && !ligados.has(t.id)
        && Math.abs(util.diffDias(t.dataCompra || t.data, data)) <= 3)
      .sort((a, b) => Math.abs(util.diffDias(a.dataCompra || a.data, data)) - Math.abs(util.diffDias(b.dataCompra || b.data, data)))[0] || null;
  }

  function htmlItemNota(i) {
    const mudou = i.original && util.norm(i.original) !== util.norm(i.nome);
    return `
      <div class="flex items-center gap-3 px-3 py-1.5 text-[12.5px]">
        <span class="min-w-0 flex-1">
          <span class="block text-white/90 truncate">${esc(i.nome)}</span>
          ${mudou ? `<span class="block text-[10.5px] text-white/35 truncate">na nota: ${esc(i.original)}</span>` : ''}
        </span>
        <span class="text-white/45 shrink-0">${String(i.qtd).replace('.', ',')} ${esc(i.unidade.toLowerCase())} × ${brl(i.valorUnit)}</span>
        <span class="text-white shrink-0 w-20 text-right hc-money">${brl(i.valorTotal)}</span>
      </div>`;
  }

  /** Produtos da nota entram na lista como comprados (um por produto genérico, sem repetir o que já está lá). */
  function guardarNaLista(itens, jaRiscados) {
    const lista = store.lista(ctx.perfil);
    const vistos = new Set(jaRiscados.map((x) => util.norm(x.nome)));
    let novos = 0;
    itens.forEach((i) => {
      const nome = i.produto || i.nome;
      const k = util.norm(nome);
      if (!k || vistos.has(k)) return;
      vistos.add(k);
      const qtd = i.unidade && i.unidade !== 'UN' ? `${String(i.qtd).replace('.', ',')} ${i.unidade.toLowerCase()}` : (i.qtd > 1 ? String(i.qtd) : '');
      const existente = lista.find((x) => util.norm(x.nome) === k);
      if (existente) {
        if (!existente.comprado) store.salvarItemLista(Object.assign({}, existente, { comprado: true }));
        return;
      }
      store.salvarItemLista({ nome, qtd, categoria: i.categoria || categoriaDe(nome), comprado: true, escopo: 'casal' });
      novos += 1;
    });
    return novos;
  }

  function conferirNota(lido) {
    const itens = lido.itens.map((i) => ({
      nome: i.nome, original: i.original || i.nome, produto: i.produto || '', marca: i.marca || '', categoria: i.categoria || categoriaDe(i.produto || i.nome),
      qtd: i.qtd, unidade: i.unidade || 'UN',
      valorUnit: centavos(i.valorUnit), valorTotal: centavos(i.valorTotal != null ? i.valorTotal : (i.valorUnit || 0) * (i.qtd || 1)),
    }));
    const somaItens = itens.reduce((s, i) => s + i.valorTotal, 0);
    const total = centavos(lido.total) || somaItens;
    const data = util.validaISO(lido.data) ? lido.data : util.hoje();
    const mercadoBruto = lido.mercado || 'Compra';
    const mercado = store.apelidoLoja(lido.cnpj) || nomeLoja(mercadoBruto);
    const pendentes = store.lista(ctx.perfil).filter((x) => !x.comprado);
    const riscar = pendentes.filter((x) => itens.some((i) => casaCom(x.nome, i.nome) || (i.produto && casaCom(x.nome, i.produto))));
    const parecido = lancamentoParecido(total, data);
    const contas = store.contasLancaveis(ctx.perfil);
    const escopoInicial = ctx.perfil === 'casal' ? 'casal' : 'casal';
    const desconto = somaItens - total;

    const corpo = `
      <form class="space-y-4" novalidate>
        <div class="flex flex-wrap items-end justify-between gap-2">
          <div class="min-w-0 flex-1">
            <label class="block"><span class="sr-only">Nome da loja</span>
              <input class="hc-field !py-1.5 !text-sm font-semibold" name="mercado" maxlength="100" value="${esc(mercado)}" aria-label="Nome da loja (pode mudar)"></label>
            <div class="text-[11px] text-white/50">${util.fmtData(data)}${lido.cnpj ? ` · CNPJ ${esc(lido.cnpj)}` : ''} · ${plural(itens.length, 'produto', 'produtos')}${lido.leitura === 'ia' ? ' · lida por IA, confira' : ''}</div>
          </div>
          <div class="text-right">
            <div class="text-xl font-bold text-white hc-money">${brl(total)}</div>
            ${desconto > 0 ? `<div class="text-[11px] text-emerald-300">desconto de ${brl(desconto)}</div>` : ''}
          </div>
        </div>
        <div class="max-h-64 overflow-y-auto rounded-xl border border-white/[0.08] divide-y divide-white/[0.05]">
          ${itens.map(htmlItemNota).join('')}
        </div>
        <label class="flex items-start gap-2 text-[13px] text-white/85 cursor-pointer">
          <input type="checkbox" class="hc-check mt-0.5" name="paraLista" checked>
          <span>Guardar os produtos na lista de compras <span class="text-white/45">(já marcados como comprados; é só desmarcar quando precisar de novo)</span></span>
        </label>
        ${riscar.length ? `<p class="text-xs text-emerald-200">✓ Vai riscar da lista: ${riscar.map((x) => esc(x.nome)).join(', ')}</p>` : ''}
        <fieldset class="space-y-2">
          <legend class="hc-label">No Financeiro</legend>
          ${parecido ? `
            <label class="flex items-start gap-2 text-[13px] text-white/85 cursor-pointer">
              <input type="radio" name="fin" value="ligar" class="mt-1" checked>
              <span>Ligar ao lançamento que já existe: <b>${esc(parecido.descricao)}</b> · ${brl(parecido.valor)} · ${util.fmtData(parecido.dataCompra || parecido.data)}${store.conta(parecido.contaId) ? ` · ${esc(store.conta(parecido.contaId).nome)}` : ''}</span>
            </label>` : ''}
          ${contas.length ? `
            <label class="flex items-start gap-2 text-[13px] text-white/85 cursor-pointer">
              <input type="radio" name="fin" value="lancar" class="mt-1"${parecido ? '' : ' checked'}>
              <span>Lançar como gasto novo (Mercado)</span>
            </label>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-6" data-so-lancar>
              <select class="hc-field !py-1.5 !text-xs" name="contaId" aria-label="Conta">${contas.map((c) => opcao(c.id, `${c.nome} · ${nomePerfil(c.dono)}`)).join('')}</select>
              ${ui.segmentado({ nome: 'escopo', valor: escopoInicial, cheio: true, rotulo: 'Quem vê', opcoes: store.escoposPermitidos(ctx.perfil).map((k) => [k, nomePerfil(k)]) })}
            </div>` : ''}
          <label class="flex items-start gap-2 text-[13px] text-white/85 cursor-pointer">
            <input type="radio" name="fin" value="nao" class="mt-1"${!parecido && !contas.length ? ' checked' : ''}>
            <span>Não mexer no Financeiro${parecido ? '' : ' (por exemplo, se a compra ainda vai chegar pela fatura)'}</span>
          </label>
        </fieldset>
        <div class="flex justify-end gap-2 pt-1">
          <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
          <button type="submit" class="hc-btn hc-btn-accent">Guardar nota</button>
        </div>
      </form>`;

    ui.modal({
      titulo: 'Conferir nota fiscal',
      corpo,
      largura: 'max-w-2xl',
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        ui.ligarSegmentados(form);
        const blocoLancar = form.querySelector('[data-so-lancar]');
        const atualizar = () => {
          const v = (form.querySelector('input[name="fin"]:checked') || {}).value;
          if (blocoLancar) blocoLancar.classList.toggle('hidden', v !== 'lancar');
        };
        form.addEventListener('change', atualizar);
        atualizar();
        form.querySelector('[data-cancelar]').addEventListener('click', fechar);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const fin = (form.querySelector('input[name="fin"]:checked') || {}).value || 'nao';
          const nomeMercado = String(form.elements.namedItem('mercado').value || '').trim() || mercado;
          const paraLista = form.elements.namedItem('paraLista').checked;
          let naLista = 0;
          let transacaoId = null;
          let escopoNota = 'casal';
          store.emLote(() => {
            if (fin === 'ligar' && parecido) {
              transacaoId = parecido.id;
              escopoNota = parecido.escopo;
            } else if (fin === 'lancar') {
              const escopo = form.elements.namedItem('escopo').value;
              const tx = store.salvarTransacao({
                tipo: 'despesa', valor: total, data, descricao: nomeMercado, categoria: 'mercado',
                contaId: form.elements.namedItem('contaId').value, escopo, autor: ctx.perfil,
                status: 'pendente', origem: 'nfce', obs: lido.chave ? `NFC-e ${lido.chave}` : '',
              });
              transacaoId = tx.id;
              escopoNota = escopo;
            }
            const nota = store.salvarNota({
              chave: lido.chave, url: lido.url, mercado: nomeMercado, cnpj: lido.cnpj, data, total, itens, transacaoId, escopo: escopoNota,
            });
            // Nome da loja diferente do que veio na nota: vira o apelido (vale para as próximas notas dela)
            if (lido.cnpj && (nomeMercado !== nomeLoja(mercadoBruto) || store.apelidoLoja(lido.cnpj))) store.renomearLoja(nota, nomeMercado);
            riscar.forEach((x) => store.salvarItemLista(Object.assign({}, x, { comprado: true })));
            if (paraLista) naLista = guardarNaLista(itens, riscar);
          });
          fechar();
          estado.aba = 'notas';
          render(false);
          ctx.toast(`Nota guardada${riscar.length ? ` · ${plural(riscar.length, 'item riscado', 'itens riscados')} da lista` : ''}${naLista ? ` · ${plural(naLista, 'produto novo', 'produtos novos')} na lista` : ''}${fin === 'lancar' ? ' · gasto lançado' : fin === 'ligar' ? ' · ligada ao lançamento' : ''}.`);
        });
      },
    });
  }

  function abrirNota(id) {
    const n = store.nota(id);
    if (!n) return;
    const tx = n.transacaoId ? store.transacao(n.transacaoId) : null;
    const corpo = `
      <div class="space-y-4">
        <form class="flex gap-2" data-renomear autocomplete="off">
          <label class="flex-1"><span class="hc-label">Nome da loja</span>
            <input class="hc-field !py-1.5" name="mercado" maxlength="100" value="${esc(n.mercado)}"></label>
          <button type="submit" class="hc-btn hc-btn-sm self-end !py-2">Renomear</button>
        </form>
        <div class="flex items-end justify-between gap-2">
          <div class="text-[11px] text-white/50">${util.fmtData(n.data)}${n.cnpj ? ` · CNPJ ${esc(n.cnpj)}` : ''} · ${plural(n.itens.length, 'produto', 'produtos')}</div>
          <div class="text-xl font-bold text-white hc-money">${brl(n.total)}</div>
        </div>
        <div class="max-h-80 overflow-y-auto rounded-xl border border-white/[0.08] divide-y divide-white/[0.05]">
          ${n.itens.map(htmlItemNota).join('')}
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" class="hc-btn hc-btn-sm" data-arrumar>${ui.icone('brilho', 'w-3.5 h-3.5')} Arrumar nomes</button>
          <button type="button" class="hc-btn hc-btn-sm" data-para-lista>${ui.icone('carrinho', 'w-3.5 h-3.5')} Pôr na lista de compras</button>
        </div>
        <p class="text-xs text-white/55">${tx ? `No Financeiro: <b class="text-white/80">${esc(tx.descricao)}</b> · ${brl(tx.valor)} · ${util.fmtData(tx.data)}` : 'Não está ligada a nenhum lançamento do Financeiro.'}</p>
        <div class="flex flex-wrap justify-between gap-2">
          <button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir nota</button>
          <div class="flex gap-2">
            ${n.url ? `<a class="hc-btn" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">Ver na SEFAZ</a>` : ''}
            <button type="button" class="hc-btn hc-btn-accent" data-fechar>Fechar</button>
          </div>
        </div>
      </div>`;
    ui.modal({
      titulo: n.mercado,
      corpo,
      largura: 'max-w-2xl',
      aoMontar: (painel, fechar) => {
        painel.querySelector('[data-fechar]').addEventListener('click', fechar);
        painel.querySelector('[data-renomear]').addEventListener('submit', (e) => {
          e.preventDefault();
          const nome = String(e.target.elements.mercado.value || '').trim();
          if (!nome || nome === n.mercado) return;
          const qtd = store.renomearLoja(n, nome);
          fechar();
          render(false);
          ctx.toast(`Loja renomeada${qtd > 1 ? ` em ${qtd} notas` : ''}${n.cnpj ? '; as próximas notas dela já vêm com esse nome' : ''}.`);
        });
        painel.querySelector('[data-arrumar]').addEventListener('click', async (e) => {
          const botao = e.currentTarget;
          botao.disabled = true;
          botao.textContent = 'Arrumando…';
          const itens = await arrumarNomes(n.itens.map((i) => Object.assign({}, i, { nome: i.original || i.nome })));
          store.salvarNota(Object.assign({}, n, { itens }));
          fechar();
          abrirNota(n.id);
          ctx.toast('Nomes arrumados (o nome da nota fica guardado embaixo).');
        });
        painel.querySelector('[data-para-lista]').addEventListener('click', () => {
          let novos = 0;
          store.emLote(() => { novos = guardarNaLista(n.itens, []); });
          ctx.toast(novos ? `${plural(novos, 'produto entrou', 'produtos entraram')} na lista (como comprados).` : 'Esses produtos já estavam na lista.');
        });
        painel.querySelector('[data-excluir]').addEventListener('click', async () => {
          const ok = await ui.confirmar({
            titulo: 'Excluir nota?',
            mensagem: `A nota de ${n.mercado} (${brl(n.total)}) sai das Compras. O lançamento do Financeiro, se houver, continua.`,
            rotulo: 'Excluir', perigo: true,
          });
          if (!ok) return;
          store.removerNota(n.id);
          fechar();
          render(false);
          ctx.toast('Nota excluída.');
        });
      },
    });
  }

  /* ------------------------------------------------------------------------
     EVENTOS
     ------------------------------------------------------------------------ */
  function aoClicar(e) {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo || !raiz.contains(alvo)) return;
    const { acao, valor, id } = alvo.dataset;
    switch (acao) {
      case 'aba':
        estado.aba = valor;
        render(false);
        break;
      case 'ler-nota':
        abrirLeitorQR();
        break;
      case 'remover-item':
        store.removerItensLista([id]);
        render(false);
        break;
      case 'limpar-comprados': {
        const ids = store.lista(ctx.perfil).filter((x) => x.comprado).map((x) => x.id);
        store.removerItensLista(ids);
        render(false);
        ctx.toast(`${plural(ids.length, 'item removido', 'itens removidos')}.`);
        break;
      }
      case 'ver-nota':
        abrirNota(id);
        break;
      default:
        break;
    }
  }

  function aoMudar(e) {
    const el = e.target;
    if (el.dataset.item) {
      const it = store.lista(ctx.perfil).find((x) => x.id === el.dataset.item);
      if (it) store.salvarItemLista(Object.assign({}, it, { comprado: el.checked }));
      render(false);
    }
  }

  let timerBusca = null;
  function aoEnviar(e) {
    if (e.target.id === 'compras-add') {
      e.preventDefault();
      const campo = e.target.elements.texto;
      adicionarTexto(campo.value, e.target.querySelector('button[type="submit"]')).then((ok) => {
        if (!ok) return;
        render(false);
        const novo = raiz && raiz.querySelector('#compras-add [name="texto"]');
        if (novo) novo.focus();
      });
    }
    if (e.target.id === 'compras-preco') e.preventDefault();
  }

  document.addEventListener('input', (e) => {
    if (!raiz || !document.contains(raiz) || e.target.id !== 'compras-busca-preco') return;
    clearTimeout(timerBusca);
    timerBusca = setTimeout(() => {
      const alvo = raiz.querySelector('#compras-precos');
      if (alvo) alvo.innerHTML = htmlBuscaPreco(e.target.value);
    }, 200);
  });

  /* ------------------------------------------------------------------------
     API PÚBLICA DO MÓDULO
     ------------------------------------------------------------------------ */
  HC.compras = {
    montar(contexto) {
      ctx = contexto;
      render(true);
    },
    pendentes: (perfil) => store.lista(perfil).filter((x) => !x.comprado).length,
    categoriaDe,
    // para testes
    _entenderLocal: entenderLocal,
    _normalizarLocal: normalizarLocal,
    _nomeLoja: nomeLoja,
    _marcaDe: marcaDe,
    _conferirNota: (contexto, lido) => { ctx = contexto; conferirNota(lido); },
  };
})();
