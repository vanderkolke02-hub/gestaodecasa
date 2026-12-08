/* ==========================================================================
   HOME CENTER — MÓDULO FINANCEIRO (Onda 1 · Núcleo)
   --------------------------------------------------------------------------
   Livro-razão do casal: cada movimentação entra UMA vez e recebe escopo
   (Casal / Perfil 1 / Perfil 2), conta, categoria e, se fizer sentido,
   vínculo com uma Entidade (casa, carro, pet, projeto...).

   Abas:  Lançamentos · Por categoria · Conciliação · Contas e cadastros
   Depende de: js/hc-core.js (HC.util, HC.store, HC.ui)
   ========================================================================== */
(function () {
  'use strict';

  const HC = window.HC;
  if (!HC || !HC.store) {
    console.warn('Home Center: carregue js/hc-core.js antes de js/hc-financeiro.js.');
    return;
  }
  const { util, store, ui } = HC;
  const esc = util.esc;
  const brl = util.brl;

  const JANELA_DIAS = 4; // tolerância de data na conciliação (compras no cartão costumam cair dias depois)
  const RE_PAGAMENTO_FATURA = /pagamento (de |do |da )?(fatura|cartao)|pgto (de |do )?(fatura|cartao)|pagto (de |do )?(fatura|cartao)|pag (de |do )?(fatura|cartao)|fatura (do |de )?cartao|deb(ito)? aut(omatico|om)?\.? (de |da |do )?(fatura|cartao)|pag(to|amento)? fat( |$)|fat(ura)? (do |de )?cart|pagamento recebido|pagamento efetuado/;

  const ABAS = [
    { id: 'geral', nome: 'Visão geral' },
    { id: 'cartoes', nome: 'Cartões' },
    { id: 'categorias', nome: 'Por categoria' },
    { id: 'lancamentos', nome: 'Lançamentos' },
    { id: 'cadastros', nome: 'Contas e cadastros' },
  ];

  const filtroVazio = () => ({ escopo: 'todos', categoria: '', conta: '', entidade: '', status: '', busca: '' });

  // Estado da interface (não é gravado; os dados ficam no HC.store)
  const estado = {
    aba: 'geral',
    mes: util.mesAtual(),
    filtro: filtroVazio(),
    conc: null,
    cartao: 'todos',
    carteiraAberta: false,
    mesCartao: null,
    ordemParc: 'falta',
    parcCurtas: false,
    destaque: null,
    ultimaConta: {},
  };

  let ctx = null;  // contexto recebido do app shell (perfil ativo, toast, navegação)
  let raiz = null; // elemento raiz do módulo (recriado a cada render)

  /* ------------------------------------------------------------------------
     AUXILIARES DE APRESENTAÇÃO
     ------------------------------------------------------------------------ */
  const nomePerfil = (k) => (k === 'casal' ? 'Casal' : ctx.nomePerfil(k));
  const tipoContaNome = (id) => (HC.TIPOS_CONTA.find((t) => t.id === id) || {}).nome || 'Conta';
  const tipoEntidadeNome = (id) => (HC.TIPOS_ENTIDADE.find((t) => t.id === id) || {}).nome || 'Entidade';
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  function htmlEscopo(k) {
    return `<span class="hc-escopo"><i style="background:${esc(ctx.corPerfil(k))}"></i>${esc(nomePerfil(k))}</span>`;
  }

  function htmlValor(t) {
    const pessoalCasal = ctx.perfil !== 'casal' && t.escopo === 'casal';
    if (t.tipo === 'receita') {
      return `<span class="hc-money font-semibold ${pessoalCasal ? 'text-emerald-300/50' : 'text-emerald-300'}">+${brl(t.valor)}</span>${pessoalCasal ? '<span class="block text-[10px] text-white/40 text-right">do casal · não é sua</span>' : ''}`;
    }
    if (t.tipo === 'transferencia') return `<span class="hc-money font-semibold text-white/70">${brl(t.valor)}</span>`;
    if (pessoalCasal) {
      return `<span class="hc-money font-semibold text-white/55">−${brl(t.valor)}</span><span class="block text-[10.5px] text-right" style="color:var(--hc-accent)">sua parte <span class="hc-money">−${brl(store.valorNoPerfil(t, ctx.perfil))}</span></span>`;
    }
    return `<span class="hc-money font-semibold text-white">−${brl(t.valor)}</span>`;
  }
  /** Quanto o lançamento conta no perfil aberto (casal: inteiro; pessoal: o seu + a sua parte do casal). */
  const vp = (t) => store.valorNoPerfil(t, ctx.perfil);
  /** Contas do perfil aberto: no pessoal, só as suas (as do casal aparecem na visão do casal). */
  const contasDoPerfil = () => store.contasDoPerfil(ctx.perfil);

  function htmlValorAssinado(centavos) {
    return centavos < 0
      ? `<span class="hc-money font-semibold text-white">−${brl(-centavos)}</span>`
      : `<span class="hc-money font-semibold text-emerald-300">+${brl(centavos)}</span>`;
  }

  /** Nome de uma conta que este perfil não enxerga (ex.: cartão pessoal do outro, com compra do casal). */
  const nomeContaPrivada = (t, destino) => {
    const dono = t.criadoPor || t.autor;
    const nome = (destino ? t.contaDestinoNome : t.contaNome) || 'Conta privada';
    return dono && dono !== 'casal' && dono !== ctx.perfil ? `${nome} de ${nomePerfil(dono)}` : nome;
  };
  const opcao = (valor, texto, selecionado) => `<option value="${esc(valor)}"${valor === selecionado ? ' selected' : ''}>${esc(texto)}</option>`;
  const opcoesCategoria = (tipo, sel, comNova) => store.categorias(tipo).map((c) => opcao(c.id, c.nome, sel)).join('')
    + (comNova ? `<option value="__nova__" data-tipo-cat="${tipo === 'receita' ? 'receita' : 'despesa'}">+ Nova categoria…</option>` : '');

  /* "+ Nova categoria…" em qualquer seletor de categoria (lista, formulário ou conciliação) */
  function pedirNomeCategoria(tipo) {
    return new Promise((resolve) => {
      let respondido = false;
      ui.modal({
        titulo: tipo === 'receita' ? 'Nova categoria de entrada' : 'Nova categoria de gasto',
        subtitulo: 'Fica disponível para toda a família.',
        largura: 'max-w-md',
        corpo: `
          <form data-nova-cat class="space-y-4" novalidate>
            <label class="block"><span class="hc-label">Nome</span>
              <input name="nome" class="hc-field" maxlength="40" autocomplete="off" placeholder="Ex.: Pix entre nós, Academia, Dízimo" data-foco></label>
            <div class="flex justify-end gap-2">
              <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
              <button type="submit" class="hc-btn hc-btn-accent">Criar</button>
            </div>
          </form>`,
        aoFechar: () => { if (!respondido) { respondido = true; resolve(null); } },
        aoMontar: (painel, fechar) => {
          const form = painel.querySelector('[data-nova-cat]');
          form.addEventListener('submit', (e) => {
            e.preventDefault();
            const nome = form.elements.nome.value.trim();
            if (!nome) return;
            respondido = true;
            resolve(nome);
            fechar();
          });
          painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        },
      });
    });
  }

  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (el && el.tagName === 'SELECT' && el.querySelector('option[value="__nova__"]')) el.dataset.valorAnterior = el.value;
  }, true);

  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'SELECT' || el.value !== '__nova__') return;
    e.stopImmediatePropagation();
    const tipo = el.selectedOptions[0].dataset.tipoCat || 'despesa';
    const padrao = [...el.options].find((o) => o.defaultSelected && o.value !== '__nova__');
    const anterior = el.dataset.valorAnterior && el.dataset.valorAnterior !== '__nova__'
      ? el.dataset.valorAnterior
      : (padrao ? padrao.value : null);
    const nome = await pedirNomeCategoria(tipo);
    const id = nome ? store.criarCategoria(nome, tipo) : null;
    el.innerHTML = opcoesCategoria(tipo, id || anterior, true);
    if (!id && anterior) el.value = anterior;
    el.dataset.valorAnterior = el.value;
    if (id) {
      el.dispatchEvent(new Event('change', { bubbles: true }));
      ctx && ctx.toast && ctx.toast(`Categoria "${store.nomeCategoria(id)}" criada.`);
    }
  }, true);

  function contaPadrao() {
    const perfil = ctx.perfil;
    const lista = store.contasLancaveis(perfil);
    const ultima = estado.ultimaConta[perfil];
    if (ultima && lista.some((c) => c.id === ultima)) return ultima;
    const escolhida = lista.find((c) => c.dono === perfil && c.tipo === 'cartao')
      || lista.find((c) => c.dono === perfil)
      || lista[0];
    return escolhida ? escolhida.id : null;
  }

  function escopoPadrao(contaId) {
    if (ctx.perfil === 'casal') return 'casal';
    const c = store.conta(contaId);
    return c && c.dono === 'casal' ? 'casal' : ctx.perfil;
  }

  function statusPadrao(contaId) {
    const c = store.conta(contaId);
    return c && c.tipo === 'carteira' ? 'conciliado' : 'pendente'; // dinheiro vivo não tem extrato
  }

  function dataPadrao() {
    const atual = util.mesAtual();
    if (estado.mes === atual) return util.hoje();
    return estado.mes < atual ? util.ultimoDiaMes(estado.mes) : `${estado.mes}-01`;
  }

  const toastValor = (texto, centavos) => (ctx.privado() ? texto : `${texto} · ${brl(centavos)}`);

  /* ------------------------------------------------------------------------
     LANÇAMENTO RÁPIDO — interpreta frases como "mercado 230,50 ontem cartão"
     ------------------------------------------------------------------------ */
  const CONECTORES = new Set(['no', 'na', 'nos', 'nas', 'em', 'de', 'do', 'da', 'dos', 'das', 'com', 'pelo', 'pela', 'para', 'pra', 'por', 'o', 'a', 'os', 'as', 'e', 'um', 'uma', 'reais', 'real']);
  const PALAVRAS_RECEITA = new Set(['recebi', 'recebido', 'recebida', 'entrada', 'ganhei', 'caiu']);
  const PALAVRAS_CASAL = new Set(['casal', 'nosso', 'nossa', 'nossos', 'nossas', 'compartilhado', 'compartilhada']);
  const PALAVRAS_PESSOAL = new Set(['pessoal', 'individual', 'meu', 'minha', 'meus', 'minhas']);
  const IGNORAR_EM_NOMES = new Set(['conta', 'cartao', 'credito', 'debito', 'corrente', 'casal', 'pessoal', 'banco', 'meu', 'minha', 'nosso', 'nossa']);

  function dataDigitada(texto) {
    const m = texto.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
    if (!m) return null;
    const hoje = util.hoje();
    let ano = m[3] ? Number(m[3]) : Number(hoje.slice(0, 4));
    if (ano < 100) ano += 2000;
    let iso = `${ano}-${util.pad(m[2])}-${util.pad(m[1])}`;
    if (!util.validaISO(iso)) return null;
    if (!m[3] && util.diffDias(iso, hoje) > 7) iso = `${ano - 1}${iso.slice(4)}`; // "28/12" digitado em janeiro
    return util.validaISO(iso) ? iso : null;
  }

  function diaDoMes(dia) {
    const hoje = util.hoje();
    let mes = util.mesDe(hoje);
    let iso = `${mes}-${util.pad(dia)}`;
    if (util.validaISO(iso) && iso <= hoje) return iso;
    mes = util.addMeses(mes, -1);
    iso = `${mes}-${util.pad(dia)}`;
    return util.validaISO(iso) ? iso : null;
  }

  /** Procura o nome de uma conta/entidade no texto: frase completa primeiro, depois uma palavra que só ela tem. */
  function casarNome(lista, nt, usado) {
    const ordenada = lista.slice().sort((a, b) => b.nome.length - a.nome.length);
    for (const item of ordenada) {
      const partes = util.norm(item.nome).split(' ').filter(Boolean);
      if (!partes.length) continue;
      for (let i = 0; i + partes.length <= nt.length; i++) {
        let ok = true;
        for (let k = 0; k < partes.length; k++) {
          if (usado[i + k] || nt[i + k] !== partes[k]) { ok = false; break; }
        }
        if (ok) {
          for (let k = 0; k < partes.length; k++) usado[i + k] = true;
          return item.id;
        }
      }
    }
    for (let i = 0; i < nt.length; i++) {
      if (usado[i] || nt[i].length < 3 || IGNORAR_EM_NOMES.has(nt[i])) continue;
      const achados = lista.filter((it) => util.norm(it.nome).split(' ').includes(nt[i]));
      if (achados.length === 1) {
        usado[i] = true;
        return achados[0].id;
      }
    }
    return null;
  }

  /** "cartão", "crédito", "dinheiro", "vr"... quando existe uma única conta daquele tipo. */
  function casarTipoConta(nt, usado) {
    const mapa = { cartao: 'cartao', credito: 'cartao', dinheiro: 'carteira', especie: 'carteira', vr: 'beneficio', va: 'beneficio', vale: 'beneficio' };
    const perfil = ctx.perfil;
    for (let i = 0; i < nt.length; i++) {
      const tipo = mapa[nt[i]];
      if (usado[i] || !tipo) continue;
      const opcoes = store.contasLancaveis(perfil).filter((c) => c.tipo === tipo);
      const preferidas = opcoes.filter((c) => c.dono === perfil);
      const escolhida = opcoes.length === 1 ? opcoes[0] : preferidas.length === 1 ? preferidas[0] : null;
      if (escolhida) {
        usado[i] = true;
        return escolhida.id;
      }
    }
    return null;
  }

  function interpretar(texto) {
    const perfil = ctx.perfil;
    const bruto = String(texto || '').trim();
    if (!bruto) return null;

    const tok = bruto.split(/\s+/);
    const nt = tok.map((t) => util.norm(t).replace(/[.,;:!?]+$/, ''));
    const usado = tok.map(() => false);
    const r = { tipo: 'despesa', valor: null, data: util.hoje(), contaId: null, entidadeId: null, escopo: null, categoria: null, descricao: '' };

    // 1. Tipo: "+" no início ou palavras de entrada
    if (tok[0].startsWith('+')) {
      r.tipo = 'receita';
      if (tok[0] === '+') usado[0] = true;
      else { tok[0] = tok[0].slice(1); nt[0] = nt[0].replace(/^\+/, ''); }
    }
    nt.forEach((w, i) => { if (PALAVRAS_RECEITA.has(w)) { r.tipo = 'receita'; usado[i] = true; } });
    if (/\b(salario|rendimento|reembolso|estorno|cashback|dividendo)/.test(nt.join(' '))) r.tipo = 'receita';

    // 2. Data: hoje, ontem, anteontem, 12/11, 12/11/2026, "dia 5"
    for (let i = 0; i < nt.length; i++) {
      if (usado[i]) continue;
      const w = nt[i];
      let data = null;
      let n = 1;
      if (w === 'hoje') data = util.hoje();
      else if (w === 'ontem') data = util.addDias(util.hoje(), -1);
      else if (w === 'anteontem') data = util.addDias(util.hoje(), -2);
      else if (/^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(w)) data = dataDigitada(w);
      else if (w === 'dia' && /^\d{1,2}$/.test(nt[i + 1] || '') && !usado[i + 1]) { data = diaDoMes(Number(nt[i + 1])); n = 2; }
      if (data) {
        r.data = data;
        for (let k = 0; k < n; k++) usado[i + k] = true;
        break;
      }
    }

    // 3. Valor: prefere números com centavos; depois qualquer número
    const lerToken = (i) => {
      if (nt[i] === 'r$' && i + 1 < nt.length && !usado[i + 1]) {
        const v = util.lerValor(nt[i + 1]);
        if (v) { usado[i] = true; usado[i + 1] = true; return Math.abs(v); }
        return null;
      }
      const m = nt[i].match(/^(?:r\$)?([+-]?\d[\d.,]*)$/);
      if (!m) return null;
      const v = util.lerValor(m[1]);
      if (v) { usado[i] = true; return Math.abs(v); }
      return null;
    };
    for (let passo = 0; passo < 2 && !r.valor; passo++) {
      for (let i = 0; i < nt.length; i++) {
        if (usado[i]) continue;
        const temCentavos = /[.,]\d{1,2}$/.test(nt[i]) || nt[i].startsWith('r$') || nt[i] === 'r$';
        if (passo === 0 && !temCentavos) continue;
        const v = lerToken(i);
        if (v) { r.valor = v; break; }
      }
    }

    // 4. Conta e entidade
    r.contaId = casarNome(store.contasLancaveis(perfil), nt, usado) || casarTipoConta(nt, usado);
    r.entidadeId = casarNome(store.entidadesLancaveis(perfil), nt, usado);

    // 5. Escopo explícito
    nt.forEach((w, i) => {
      if (usado[i]) return;
      if (PALAVRAS_CASAL.has(w)) { r.escopo = 'casal'; usado[i] = true; }
      else if (PALAVRAS_PESSOAL.has(w) && perfil !== 'casal') { r.escopo = perfil; usado[i] = true; }
    });

    // 6. Descrição = o que sobrou
    const resto = tok.filter((_, i) => !usado[i]);
    while (resto.length && CONECTORES.has(util.norm(resto[0]))) resto.shift();
    while (resto.length && CONECTORES.has(util.norm(resto[resto.length - 1]))) resto.pop();
    let desc = resto.join(' ').replace(/^[-–—:,;]+|[-–—:,;]+$/g, '').trim();

    // 7. Categoria + padrões
    r.categoria = store.sugerirCategoria(desc || bruto, r.tipo);
    if (!desc) desc = store.nomeCategoria(r.categoria);
    r.descricao = desc.charAt(0).toUpperCase() + desc.slice(1);
    if (!r.contaId) r.contaId = contaPadrao();
    if (!r.escopo) r.escopo = escopoPadrao(r.contaId);
    if (!r.entidadeId) {
      const e = store.sugerirEntidade(r.categoria, r.escopo === 'casal' ? 'casal' : perfil);
      if (e) r.entidadeId = e.id;
    }
    return r;
  }

  function htmlPreview(r) {
    if (!r) {
      return `<span class="text-white/45 leading-relaxed">Digite valor e descrição. Se quiser: data (<b class="text-white/70">ontem</b>, <b class="text-white/70">12/11</b>), nome da conta, <b class="text-white/70">casal</b> ou <b class="text-white/70">pessoal</b>. Comece com <b class="text-white/70">+</b> para entradas. <b class="text-white/70">Enter</b> lança.</span>`;
    }
    const conta = store.conta(r.contaId);
    const ent = r.entidadeId ? store.entidade(r.entidadeId) : null;
    const chips = [
      `<span class="hc-chip ${r.tipo === 'receita' ? 'hc-chip-ok' : ''}">${ui.icone(r.tipo === 'receita' ? 'entrada' : 'saida', 'w-3 h-3')}${r.tipo === 'receita' ? 'Entrada' : 'Saída'}</span>`,
      r.valor ? `<span class="hc-chip hc-chip-accent"><b class="hc-money">${brl(r.valor)}</b></span>` : '<span class="hc-chip hc-chip-warn">Falta o valor</span>',
      `<span class="hc-chip"><b>${esc(r.descricao)}</b></span>`,
      `<span class="hc-chip">${esc(store.nomeCategoria(r.categoria))}</span>`,
      conta ? `<span class="hc-chip">${ui.icone('cartao', 'w-3 h-3')}${esc(conta.nome)}</span>` : '<span class="hc-chip hc-chip-warn">Sem conta</span>',
      `<span class="hc-chip">${esc(util.rotuloDataCurta(r.data))}</span>`,
      htmlEscopo(r.escopo),
    ];
    if (ent) chips.push(`<span class="hc-chip">${ui.icone('elo', 'w-3 h-3')}${esc(ent.nome)}</span>`);
    return chips.join('');
  }

  function lancarRapido() {
    const input = raiz.querySelector('#fin-rapido-txt');
    const r = interpretar(input.value);
    if (!r) { input.focus(); return; }
    if (!r.valor) { ctx.toast('Faltou o valor — ex.: "mercado 230,50".'); input.focus(); return; }
    if (!r.contaId) { ctx.toast('Cadastre uma conta antes de lançar.'); abrirFormConta(null); return; }
    const t = store.salvarTransacao({
      tipo: r.tipo, valor: r.valor, data: r.data, descricao: r.descricao, categoria: r.categoria,
      contaId: r.contaId, entidadeId: r.entidadeId, escopo: r.escopo, autor: ctx.perfil,
      status: statusPadrao(r.contaId), origem: 'rapido',
    });
    estado.ultimaConta[ctx.perfil] = t.contaId;
    estado.destaque = t.id;
    estado.mes = util.mesDe(t.data);
    render(false);
    const novoInput = raiz.querySelector('#fin-rapido-txt');
    if (novoInput) novoInput.focus();
    ctx.toast(toastValor(`Lançado: ${t.descricao}`, t.valor));
  }

  /* ------------------------------------------------------------------------
     MOTOR DE CONCILIAÇÃO — lê OFX/CSV e cruza com o livro-razão
     ------------------------------------------------------------------------ */
  function lerDataTexto(s) {
    const v = String(s || '').trim();
    let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      const iso = `${m[1]}-${m[2]}-${m[3]}`;
      return util.validaISO(iso) ? iso : null;
    }
    m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/);
    if (m) {
      let ano = Number(m[3]);
      if (ano < 100) ano += 2000;
      const iso = `${ano}-${util.pad(m[2])}-${util.pad(m[1])}`;
      return util.validaISO(iso) ? iso : null;
    }
    return null;
  }

  function lerOFX(texto) {
    const tag = (bloco, nome) => {
      const m = bloco.match(new RegExp(`<${nome}>\\s*([^<\\r\\n]+)`, 'i'));
      return m ? m[1].trim().replace(/&amp;/g, '&') : '';
    };
    const linhas = [];
    texto.split(/<STMTTRN>/i).slice(1).forEach((bloco) => {
      const dt = tag(bloco, 'DTPOSTED').replace(/\D/g, '').slice(0, 8);
      const data = dt.length === 8 ? `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}` : null;
      const valor = util.lerValor(tag(bloco, 'TRNAMT'));
      const descricao = (tag(bloco, 'MEMO') || tag(bloco, 'NAME') || 'Sem descrição').replace(/\s+/g, ' ');
      const fitid = tag(bloco, 'FITID');
      if (data && util.validaISO(data) && valor) linhas.push({ data, descricao, valor, ref: fitid ? `ofx:${fitid}` : '' });
    });
    return { formato: 'ofx', linhas };
  }

  function dividirCSV(linha, sep) {
    const out = [];
    let atual = '';
    let aspas = false;
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i];
      if (aspas) {
        if (ch === '"') {
          if (linha[i + 1] === '"') { atual += '"'; i++; } else aspas = false;
        } else atual += ch;
      } else if (ch === '"') aspas = true;
      else if (ch === sep) { out.push(atual.trim()); atual = ''; }
      else atual += ch;
    }
    out.push(atual.trim());
    return out;
  }

  const RE_CELULA_VALOR = /^[-+(]?\s*(r\$)?\s*[-+]?[\d.,]*\d\)?\s*[-dc]?$/i;

  function lerCSV(texto) {
    const brutas = texto.split(/\r?\n/).filter((l) => l.trim());
    if (!brutas.length) return { formato: 'csv', linhas: [] };
    const amostra = brutas.slice(0, 10).join('\n');
    const sep = [';', ',', '\t', '|'].reduce((melhor, c) => (amostra.split(c).length > amostra.split(melhor).length ? c : melhor), ';');
    const celulas = brutas.map((l) => dividirCSV(l, sep));

    // Procura um cabeçalho com colunas de data e valor (ou crédito/débito)
    let col = null;
    let inicio = 0;
    for (let i = 0; i < Math.min(celulas.length, 15); i++) {
      const cab = celulas[i].map((c) => util.norm(c));
      const iData = cab.findIndex((c) => /^(data|date|dt)\b/.test(c));
      const iValor = cab.findIndex((c) => /valor|amount|value|quantia|montante/.test(c));
      const iCred = cab.findIndex((c) => /^(credito|entrada)/.test(c));
      const iDeb = cab.findIndex((c) => /^(debito|saida)/.test(c));
      if (iData > -1 && (iValor > -1 || (iCred > -1 && iDeb > -1))) {
        const livre = (k) => k !== iData && k !== iValor;
        let iDesc = cab.findIndex((c, k) => livre(k) && /descri|title|titulo|estabelec/.test(c));
        if (iDesc < 0) iDesc = cab.findIndex((c, k) => livre(k) && /hist|lancamento|memo|detalhe|nome/.test(c));
        const iRef = cab.findIndex((c) => /^(identificador|id|fitid|documento|n doc)/.test(c));
        col = { data: iData, valor: iValor, cred: iCred, deb: iDeb, desc: iDesc, ref: iRef };
        inicio = i + 1;
        break;
      }
    }

    const linhas = [];
    const ocorrencias = {};
    for (let i = inicio; i < celulas.length; i++) {
      const cel = celulas[i];
      let data = null;
      let valor = null;
      let descricao = '';
      let ref = '';
      if (col) {
        data = lerDataTexto(cel[col.data]);
        if (col.valor > -1) valor = util.lerValor(cel[col.valor]);
        else valor = Math.abs(util.lerValor(cel[col.cred]) || 0) - Math.abs(util.lerValor(cel[col.deb]) || 0);
        if (col.desc > -1) descricao = cel[col.desc] || '';
        else descricao = cel.filter((_, k) => k !== col.data && k !== col.valor).sort((a, b) => b.length - a.length)[0] || '';
        if (col.ref > -1 && cel[col.ref]) ref = `csv:${cel[col.ref]}`;
      } else {
        // Sem cabeçalho: deduz data (1ª célula que é data), valor (última célula numérica) e descrição (maior texto)
        const iD = cel.findIndex((c) => lerDataTexto(c));
        if (iD < 0) continue;
        data = lerDataTexto(cel[iD]);
        let iV = -1;
        for (let k = cel.length - 1; k >= 0; k--) {
          if (k !== iD && RE_CELULA_VALOR.test(cel[k]) && util.lerValor(cel[k])) { iV = k; break; }
        }
        if (iV < 0) continue;
        valor = util.lerValor(cel[iV]);
        descricao = cel.filter((c, k) => k !== iD && k !== iV && /[a-z]/i.test(c)).sort((a, b) => b.length - a.length)[0] || '';
      }
      descricao = String(descricao).replace(/\s+/g, ' ').trim() || 'Sem descrição';
      if (!data || !valor || /^saldo\b|saldo (anterior|do dia|final|disponivel)/i.test(util.norm(descricao))) continue;
      if (!ref) {
        const base = `${data}|${valor}|${util.chaveDescricao(descricao)}`;
        ocorrencias[base] = (ocorrencias[base] || 0) + 1;
        ref = `csv:${base}#${ocorrencias[base]}`;
      }
      linhas.push({ data, descricao, valor, ref });
    }
    return { formato: 'csv', linhas };
  }

  function lerExtrato(texto) {
    const t = String(texto || '').replace(/^﻿/, '');
    return /<STMTTRN>/i.test(t) ? lerOFX(t) : lerCSV(t);
  }

  function similaridade(a, b) {
    if (!a.length || !b.length) return 0;
    let comuns = 0;
    a.forEach((x) => {
      if (b.some((y) => y === x || (x.length >= 4 && y.length >= 4 && (x.startsWith(y.slice(0, 4)) || y.startsWith(x.slice(0, 4)))))) comuns += 1;
    });
    return comuns / Math.max(a.length, b.length);
  }

  /** Cruza linhas do extrato com o livro-razão da conta: mesma referência, ou mesmo valor + data próxima + descrição parecida. */
  /** Referência do extrato desta conta num lançamento (transferência tem uma por lado). */
  function refDoLado(t, contaId) {
    if (t.tipo !== 'transferencia') return t.importRef;
    if (!t.importConta) return null; // transferência antiga: não se sabe de que lado veio
    return t.importConta === contaId ? t.importRef : t.importRef2;
  }
  /** O que gravar ao conciliar um lançamento com uma linha do extrato desta conta. */
  function refsAoConciliar(t, contaId, ref) {
    if (t.tipo !== 'transferencia') return { importRef: t.importRef || ref || null };
    if (!t.importRef) return { importRef: ref || null, importConta: contaId };
    if (!t.importConta) return t.importRef === ref ? {} : { importRef2: t.importRef2 || ref || null };
    return t.importConta === contaId ? {} : { importRef2: t.importRef2 || ref || null };
  }

  function cruzar(linhas, contaId) {
    const candidatos = store.transacoes()
      .filter((t) => t.contaId === contaId || t.contaDestinoId === contaId)
      .map((t) => ({ t, v: store.efeitoNaConta(t, contaId), palavras: util.palavras(t.descricao) }));
    const usados = new Set();
    const par = new Array(linhas.length).fill(null);

    // 1) Mesma referência (arquivo já importado antes)
    linhas.forEach((l, i) => {
      if (!l.ref) return;
      const c = candidatos.find((x) => !usados.has(x.t.id) && (x.t.importRef === l.ref || x.t.importRef2 === l.ref));
      if (c) { usados.add(c.t.id); par[i] = c; }
    });

    // 2) Valor exato + data na janela, escolhendo os melhores pares primeiro
    const pares = [];
    linhas.forEach((l, i) => {
      if (par[i]) return;
      const pl = util.palavras(l.descricao);
      candidatos.forEach((c) => {
        if (usados.has(c.t.id) || c.v !== l.valor) return;
        const refLado = refDoLado(c.t, contaId);
        if (refLado && l.ref && refLado !== l.ref) return; // já casado com outra linha de extrato
        // Fatura: compara pela data da compra (a "data" é o mês da fatura)
        const dias = Math.min(
          Math.abs(util.diffDias(c.t.dataCompra || c.t.data, l.dataCompra || l.data)),
          Math.abs(util.diffDias(c.t.data, l.data)),
        );
        if (dias > JANELA_DIAS) return;
        pares.push({ i, c, pontos: dias - similaridade(pl, c.palavras) * 3 + (c.t.status === 'pendente' ? 0 : 0.5) });
      });
    });
    pares.sort((a, b) => a.pontos - b.pontos);
    pares.forEach((p) => {
      if (par[p.i] || usados.has(p.c.t.id)) return;
      usados.add(p.c.t.id);
      par[p.i] = p.c;
    });

    const datas = linhas.map((l) => l.dataCompra || l.data).concat(linhas.map((l) => l.data)).sort();
    const inicio = datas[0];
    const fim = datas[datas.length - 1];
    const encontrados = [];
    const novos = [];
    linhas.forEach((l, i) => {
      const c = par[i];
      if (c) encontrados.push({ i, linha: l, t: c.t, dias: util.diffDias(c.t.data, l.data), jaConciliado: c.t.status === 'conciliado' });
      else novos.push({ i, linha: l });
    });
    const semPar = candidatos
      .filter((c) => !usados.has(c.t.id) && c.t.status === 'pendente' && c.t.data >= inicio && c.t.data <= fim)
      .map((c) => c.t)
      .sort((a, b) => a.data.localeCompare(b.data));
    return { encontrados, novos, semPar, inicio, fim };
  }

  /* ---------- Transferência entre as próprias contas (valor, nome e banco) ---------- */
  const BANCOS = [
    { id: 'santander', re: /santander/ },
    { id: 'inter', re: /\bbanco inter\b|\bbco inter\b|\binter\b/ },
    { id: 'mercadopago', re: /mercado ?pago|\bmp\b/ },
    { id: 'nubank', re: /nubank|\bnu pagamentos\b|\bnu\b/ },
    { id: 'itau', re: /\bitau\b/ },
    { id: 'bradesco', re: /bradesco/ },
    { id: 'caixa', re: /caixa econ|\bcaixa\b|\bcef\b/ },
    { id: 'bb', re: /banco do brasil|bco do brasil|\bbb\b/ },
    { id: 'c6', re: /\bc6\b/ },
    { id: 'picpay', re: /picpay/ },
    { id: 'pagbank', re: /pagbank|pag ?seguro/ },
    { id: 'btg', re: /\bbtg\b/ },
    { id: 'xp', re: /\bxp\b/ },
    { id: 'sicoob', re: /sicoob/ },
    { id: 'sicredi', re: /sicredi/ },
    { id: 'neon', re: /\bneon\b/ },
    { id: 'original', re: /banco original|bco original/ },
    { id: 'banrisul', re: /banrisul/ },
    { id: 'safra', re: /\bsafra\b/ },
    { id: 'pan', re: /banco pan\b|bco pan\b/ },
    { id: 'will', re: /will ?bank/ },
  ];
  // Site de cada banco (de onde veio a logo salva em img/bancos; se faltar a imagem, fica o selo com a sigla)
  const SITE_BANCO = {
    santander: 'santander.com.br', inter: 'inter.co', mercadopago: 'mercadopago.com.br', nubank: 'nubank.com.br',
    itau: 'itau.com.br', bradesco: 'bradesco.com.br', caixa: 'caixa.gov.br', bb: 'bb.com.br', c6: 'c6bank.com.br',
    picpay: 'picpay.com', pagbank: 'pagbank.com.br', btg: 'btgpactual.com', xp: 'xpi.com.br', sicoob: 'sicoob.com.br',
    sicredi: 'sicredi.com.br', neon: 'neon.com.br', original: 'original.com.br', banrisul: 'banrisul.com.br',
    safra: 'safra.com.br', pan: 'bancopan.com.br', will: 'bancowill.com.br',
  };
  const NOME_BANCO = {
    santander: 'Santander', inter: 'Inter', mercadopago: 'Mercado Pago', nubank: 'Nubank', itau: 'Itaú', bradesco: 'Bradesco',
    caixa: 'Caixa', bb: 'Banco do Brasil', c6: 'C6 Bank', picpay: 'PicPay', pagbank: 'PagBank', btg: 'BTG', xp: 'XP',
    sicoob: 'Sicoob', sicredi: 'Sicredi', neon: 'Neon', original: 'Original', banrisul: 'Banrisul', safra: 'Safra', pan: 'Banco Pan', will: 'Will Bank',
  };
  // Logos salvas no projeto (img/bancos), baixadas do ícone oficial do site de cada banco
  const logoBanco = (id) => (SITE_BANCO[id] ? `img/bancos/${id}.png` : null);
  const siglaDe = (nome) => (String(nome || '?').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('') || '?').toUpperCase();
  /** Selo redondo do banco: logo oficial por cima do selo colorido com a sigla. */
  function htmlSeloBanco(nome, bancoId, classe) {
    const [c1, c2] = corCartao({ nome: nome + ' ' + (NOME_BANCO[bancoId] || ''), id: String(nome) });
    const logo = logoBanco(bancoId);
    return `<span class="hc-selo ${classe || ''}" style="--c1:${c1};--c2:${c2}"><span class="hc-selo-sigla">${esc(siglaDe(NOME_BANCO[bancoId] || nome))}</span>${logo ? `<img src="${logo}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
  }
  const bancoDe = (texto) => {
    const d = util.norm(texto || '');
    const b = BANCOS.find((x) => x.re.test(d));
    return b ? b.id : null;
  };
  // Palavras de extrato que não são nome de pessoa
  const NAO_E_NOME = new Set(['pix', 'enviado', 'enviada', 'recebido', 'recebida', 'transferencia', 'transf', 'ted', 'doc',
    'pagamento', 'pagto', 'pgto', 'conta', 'corrente', 'poupanca', 'banco', 'bco', 'para', 'from', 'credito', 'debito',
    'deposito', 'saida', 'entrada', 'instituicao', 'pagamentos', 'brasil', 'ltda', 'agencia', 'mesma', 'titularidade',
    'cpf', 'cnpj', 'chave', 'aleatoria', 'mercado', 'pago', 'envio', 'recebimento', 'realizado', 'realizada', 'perfil', 'celular', 'email', 'qrcode', 'agendado', 'agendada', 'devolvido', 'estorno']);
  // "Vanderkolke" = "VANDERKOLK", "Giovanna" = "GIOVANA": sem letra dobrada nem vogal no fim
  const raizNome = (w) => w.replace(/(.)\1+/g, '$1').replace(/[aeiou]$/, '');
  /** Palavras de nome numa descrição (tira termos de extrato, bancos e números). */
  const nomesNaDescricao = (s) => util.norm(s || '').split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !/\d/.test(w) && !NAO_E_NOME.has(w) && !BANCOS.some((b) => b.re.test(w)))
    .map(raizNome);

  /** Nomes dos donos de uma conta, como estão no perfil (conta do casal: os dois). */
  function nomesDonos(conta) {
    const donos = conta.dono === 'casal' ? ['perfil1', 'perfil2'] : [conta.dono];
    return donos.map((k) => nomesNaDescricao(ctx.nomePerfil(k))[0]).filter(Boolean);
  }

  /** Contas para onde uma transferência pode ir (ou de onde pode vir). */
  const contasDeTransferencia = (conta) => store.contasLancaveis(ctx.perfil)
    .filter((x) => (!conta || x.id !== conta.id) && !['cartao', 'investimento', 'beneficio'].includes(x.tipo));

  /** Lançamento já importado na outra conta: valor ao contrário, mesmo dia (Pix é na hora; aceita 1 dia de virada). */
  function parNoOutroLado(outra, linha, usados) {
    let melhor = null;
    store.transacoes().forEach((t) => {
      if (t.tipo === 'transferencia' || t.contaId !== outra.id || usados.has(t.id)) return;
      if (store.efeitoNaConta(t, outra.id) !== -linha.valor) return;
      const dias = Math.abs(util.diffDias(t.data, linha.data));
      if (dias > 1 || (melhor && melhor.dias <= dias)) return;
      melhor = { t, dias };
    });
    return melhor && melhor.t;
  }

  /**
   * A linha é transferência entre contas suas? Olha valor (o outro lado já importado no mesmo dia),
   * nome (o mesmo nome nos dois extratos, ou o nome do dono da outra conta) e banco (da outra conta).
   * Dois de três = transferência; um só = sugere, sem marcar.
   */
  function entreContasPara(conta, linha, usados) {
    if (!linha.valor) return null;
    let melhor = null;
    const bancoAqui = bancoDe(conta.nome);
    const nomesLinha = nomesNaDescricao(linha.descricao);
    contasDeTransferencia(conta).forEach((outra) => {
      const par = parNoOutroLado(outra, linha, usados);
      const nomesPar = par ? nomesNaDescricao(par.descricao) : [];
      const donos = nomesDonos(outra);
      const nome = nomesLinha.some((w) => nomesPar.includes(w) || donos.includes(w));
      const banco = bancoDe(outra.nome);
      const bancoOk = Boolean(banco && banco !== bancoAqui && BANCOS.find((b) => b.id === banco).re.test(util.norm(linha.descricao)));
      const pontos = (nome ? 1 : 0) + (bancoOk ? 1 : 0) + (par ? 1 : 0);
      if (pontos < 2 && !nome && !par) return;
      if (melhor && (melhor.pontos > pontos || (melhor.pontos === pontos && (melhor.par || !par)))) return;
      melhor = { conta: outra, nome, banco: bancoOk, valor: Boolean(par), par: par ? par.id : null, pontos };
    });
    if (!melhor) return null;
    melhor.forte = melhor.pontos >= 2;
    return melhor;
  }

  /** Texto curto com o que bateu: "nome · banco · valor". */
  const sinaisEntreContas = (ec) => [ec.valor && 'valor', ec.nome && 'nome', ec.banco && 'banco'].filter(Boolean).join(' · ');

  /** Cartões que podem receber o pagamento da fatura, o mais provável primeiro (mesmo banco no nome). */
  // Aplicação / resgate no extrato → aporte ou resgate de um investimento (aba Investimentos)
  const RE_APLICACAO = /aplica|\baplic\b|\bapl\b|caixinha|cofrinho|porquinho|guardad|guardar|\breserva\b|reservad[oa]|\bcdb\b|\brdb\b|\blci\b|\blca\b|tesouro|invest|poupanca|previdencia|corretora/;
  const RE_RESGATE = /resgat|\bresg\b|retirad[oa]? (da |de |do )?(caixinha|reserva|poupanca|cofrinho)|dinheiro retirad/;
  const RE_RENDIMENTO = /rendimento|\brend\b|juros|dividendo/;

  /** 'aporte' | 'resgate' | null para uma linha do extrato. */
  function movimentoInvest(descricao, valor) {
    const d = util.norm(descricao);
    if (valor < 0 && RE_APLICACAO.test(d) && !RE_RESGATE.test(d)) return 'aporte';
    if (valor > 0 && (RE_RESGATE.test(d) || (RE_APLICACAO.test(d) && !RE_RENDIMENTO.test(d)))) return 'resgate';
    return null;
  }

  /** Investimentos que o perfil pode movimentar, o mais provável primeiro. */
  function investimentosPara(conta, descricao) {
    const lista = store.contasLancaveis(ctx.perfil).filter((x) => x.tipo === 'investimento');
    const d = util.norm(descricao || '');
    const pd = util.palavras(descricao || '');
    const pc = conta ? util.palavras(conta.nome) : [];
    const pontos = (x) => {
      const inv = x.invest || {};
      const px = util.palavras(`${x.nome} ${inv.palavras || ''}`);
      const prod = HC.PRODUTOS_INVEST.find((p) => p.id === inv.produto);
      return px.filter((w) => pd.includes(w)).length * 2
        + (prod && prod.re.test(d) ? 2 : 0)
        + px.filter((w) => pc.includes(w)).length
        + (conta && x.dono === conta.dono ? 0.5 : 0);
    };
    return lista.sort((a, b) => pontos(b) - pontos(a));
  }

  /**
   * Nome da caixinha quando o extrato traz ("Dinheiro reservado MEGA DA VIRADA", "Dinheiro retirado Cofrinho da virada",
   * "Aplicação na caixinha Viagem"). null quando não dá para saber.
   */
  const RE_NOME_CAIXINHA = /(?:reservad[oa]|retirad[oa]|guardad[oa]|aplicad[oa]|resgatad[oa]|aplica[cç][aã]o|resgate)\s+(?:(?:n[ao]s?|d[ao]s?|em|para|pra)\s+)?(?:(?:caixinha|porquinho)\s+(?:(?:d[aeo]s?)\s+)?)?(.+)$/i;
  function nomeCaixinha(descricao) {
    const m = String(descricao || '').trim().match(RE_NOME_CAIXINHA);
    if (!m) return null;
    const nome = m[1].replace(/\s+/g, ' ').trim();
    if (nome.length < 2 || /^\d/.test(nome) || /^(automatic|programad|cdb|rdb|lci|lca|tesouro)/i.test(util.norm(nome))) return null;
    // Título bonito: "MEGA DA VIRADA" → "Mega da Virada"
    return nome.toLowerCase().replace(/(^|\s)(\S)/g, (x, a, b) => a + b.toUpperCase())
      .replace(/\s(Da|De|Do|Das|Dos|E|Em|Na|No)(?=\s)/g, (x) => x.toLowerCase());
  }
  const NOVO_INVEST = 'novo-invest:';
  /** Investimento já cadastrado com este nome (ou com o nome nas palavras do extrato). */
  function investimentoPorNome(nome) {
    const n = util.norm(nome);
    return store.contasLancaveis(ctx.perfil).find((x) => x.tipo === 'investimento'
      && (util.norm(x.nome) === n || util.norm((x.invest && x.invest.palavras) || '').split(/\s*[,;]\s*/).includes(n))) || null;
  }
  /** Id do investimento da caixinha; cria na aba Investimentos se ainda não existe. */
  function garantirInvestimento(nome, conta, data) {
    const ja = investimentoPorNome(nome);
    if (ja) return ja.id;
    const novo = store.salvarConta({
      nome, tipo: 'investimento', dono: conta ? conta.dono : (ctx.perfil === 'casal' ? 'casal' : ctx.perfil), saldoInicial: 0,
      invest: { produto: 'caixinha', palavras: nome, desde: String(data || util.hoje()).slice(0, 7), rentab: conta ? conta.nome : '' },
    });
    criadosAgora.add(novo.id);
    return novo.id;
  }
  // Caixinha criada agora a partir do extrato: se só aparecem retiradas, o dinheiro já estava lá antes.
  // O saldo inicial cobre isso para o investimento nunca ficar negativo.
  const criadosAgora = new Set();
  function acertarSaldoInicial() {
    criadosAgora.forEach((id) => {
      const c = store.conta(id);
      if (!c) return;
      const saldo = store.saldoConta(id);
      if (saldo < 0) store.salvarConta(Object.assign({}, c, { saldoInicial: (c.saldoInicial || 0) - saldo }));
    });
    criadosAgora.clear();
  }
  /** Resolve o destino escolhido na conciliação ("novo-invest:Nome" vira um investimento de verdade). */
  function destinoReal(destino, conta, data) {
    if (destino && destino.startsWith(NOVO_INVEST)) return garantirInvestimento(destino.slice(NOVO_INVEST.length), conta, data);
    return destino;
  }

  /** Lançamentos já gravados como gasto/entrada que na verdade são caixinha (para mover para Investimentos). */
  function caixinhasComoGasto() {
    return store.transacoesVisiveis(ctx.perfil).filter((t) => {
      if (t.tipo !== 'despesa' && t.tipo !== 'receita') return false;
      const conta = store.conta(t.contaId);
      if (!conta || ['cartao', 'investimento', 'beneficio'].includes(conta.tipo)) return false;
      if (!nomeCaixinha(t.descricao)) return false;
      return Boolean(movimentoInvest(t.descricao, t.tipo === 'despesa' ? -t.valor : t.valor));
    });
  }
  function moverCaixinhas() {
    const lista = caixinhasComoGasto();
    const nomes = new Set();
    lista.forEach((t) => {
      const conta = store.conta(t.contaId);
      const nome = nomeCaixinha(t.descricao);
      nomes.add(nome);
      const inv = garantirInvestimento(nome, conta, t.data);
      const entrada = t.tipo === 'receita'; // resgate: o dinheiro sai da caixinha e volta para a conta
      store.salvarTransacao(Object.assign({}, t, {
        tipo: 'transferencia', categoria: null, entidadeId: null,
        contaId: entrada ? inv : t.contaId, contaDestinoId: entrada ? t.contaId : inv,
        importConta: t.importRef ? t.contaId : null,
      }));
    });
    acertarSaldoInicial();
    return { n: lista.length, nomes: [...nomes] };
  }
  function htmlAvisoCaixinhas() {
    const lista = caixinhasComoGasto();
    if (!lista.length) return '';
    const nomes = [...new Set(lista.map((t) => nomeCaixinha(t.descricao)))];
    const listaNomes = nomes.slice(0, 3).join(', ') + (nomes.length > 3 ? ` e mais ${nomes.length - 3}` : '');
    return `
      <section class="hc-panel p-4 flex flex-col sm:flex-row sm:items-center gap-3 border border-cyan-300/25">
        <span class="shrink-0 inline-flex w-10 h-10 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-300">${ui.icone('cofrinho', 'w-5 h-5')}</span>
        <div class="min-w-0 flex-1">
          <p class="text-sm text-white font-medium">${lista.length} movimento${lista.length > 1 ? 's' : ''} de caixinha contado${lista.length > 1 ? 's' : ''} como gasto e entrada</p>
          <p class="text-xs text-white/55 mt-0.5">${esc(listaNomes)} · dinheiro guardado não é gasto. Movendo, ${nomes.length > 1 ? 'elas aparecem' : 'ela aparece'} na aba Investimentos com o saldo.</p>
        </div>
        <button type="button" class="hc-btn hc-btn-primary hc-btn-sm shrink-0" data-acao="mover-caixinhas">Mover para Investimentos</button>
      </section>`;
  }

  function cartoesParaPagamento(conta) {
    const cartoes = store.contasLancaveis(ctx.perfil).filter((x) => x.tipo === 'cartao');
    if (!conta) return cartoes;
    const palavras = util.palavras(conta.nome);
    const pontos = (x) => util.palavras(x.nome).filter((p) => palavras.includes(p)).length + (x.dono === conta.dono ? 0.5 : 0);
    return cartoes.sort((a, b) => pontos(b) - pontos(a));
  }

  /** Vale com crédito antecipado: o crédito que cai perto do fim do mês vale para o mês seguinte. */
  function creditoAntecipado(conta, linha) {
    const r = conta && conta.tipo === 'beneficio' && conta.recarga;
    if (!r || !r.antecipado || linha.valor <= 0 || !util.validaISO(linha.data)) return null;
    const mes = util.mesDe(linha.data);
    const alvo = store.dataCreditoRecarga(r, util.addMeses(mes, 1)); // crédito esperado neste mês
    return util.diffDias(linha.data, alvo) >= -5 ? `${util.addMeses(mes, 1)}-01` : null;
  }

  /** Recargas estimadas (pendentes) dos meses em que o extrato traz créditos novos marcados. */
  function recargasParaTrocar(c) {
    const conta = store.conta(c.contaId);
    if (!conta || conta.tipo !== 'beneficio' || !c.resultado) return [];
    const meses = new Set(c.resultado.novos
      .filter((n) => n.linha.valor > 0 && c.selecionados.has(n.i))
      .map((n) => util.mesDe(n.linha.data)));
    const usadas = new Set(c.resultado.encontrados.map((e) => e.t.id));
    return store.transacoes().filter((t) => t.origem === 'recarga' && t.status === 'pendente' && t.contaId === c.contaId
      && !usadas.has(t.id) && meses.has(util.mesDe(t.data)));
  }

  function recalcularConciliacao() {
    const c = estado.conc;
    const contaConc = store.conta(c.contaId);
    c.linhas = c.brutas.map((l) => {
      const linha = Object.assign({}, l, { valor: c.inverter ? -l.valor : l.valor });
      const ref = creditoAntecipado(contaConc, linha);
      if (ref) {
        linha.dataCompra = linha.data;
        linha.data = ref;
      } else if (c.vencimento) {
        const compra = l.dataCompra || l.data;
        linha.data = c.vencimento;
        if (compra !== c.vencimento) linha.dataCompra = compra; else delete linha.dataCompra;
      }
      return linha;
    });
    c.resultado = cruzar(c.linhas, c.contaId);
    // A recarga estimada não é "sem correspondência": é trocada pelos créditos reais
    c.resultado.semPar = c.resultado.semPar.filter((t) => t.origem !== 'recarga');
    c.selecionados = new Set();
    c.categorias = {};
    c.categoriasTocadas = new Set();
    c.dicas = {};
    c.transferencias = {};
    c.investir = {}; // linha → 'aporte' | 'resgate' (transferência com um investimento)
    c.entre = {}; // linha → transferência entre contas suas ({ conta, nome, banco, valor, par, forte })
    const paresUsados = new Set();
    c.escopos = {}; // conta pessoal: cada linha pode virar "Casal" (padrão: dono da conta)
    c.trocarRecarga = true; // vale: créditos reais substituem a recarga estimada
    const conta = contaConc;
    const cartoes = cartoesParaPagamento(conta);
    let ec;
    c.resultado.novos.forEach((n) => {
      const tipo = n.linha.valor < 0 ? 'despesa' : 'receita';
      c.categorias[n.i] = conta && conta.tipo === 'beneficio' && tipo === 'receita'
        ? 'beneficios' : store.sugerirCategoria(n.linha.descricao, tipo);
      const pagamento = RE_PAGAMENTO_FATURA.test(util.norm(n.linha.descricao));
      if (pagamento && conta && conta.tipo !== 'cartao' && n.linha.valor < 0 && cartoes.length) {
        // Saída da conta para pagar a fatura → vira transferência para o cartão
        c.transferencias[n.i] = cartoes[0].id;
        c.selecionados.add(n.i);
      } else if (conta && !['cartao', 'investimento'].includes(conta.tipo) && movimentoInvest(n.linha.descricao, n.linha.valor)) {
        // Aplicação → aporte · resgate → volta para a conta (não é gasto nem receita)
        const mov = movimentoInvest(n.linha.descricao, n.linha.valor);
        const invs = investimentosPara(conta, n.linha.descricao);
        const nomeCx = nomeCaixinha(n.linha.descricao);
        if (nomeCx) {
          // Caixinha com nome no extrato: vai para ela (cria na aba Investimentos se ainda não existe)
          const ja = investimentoPorNome(nomeCx);
          c.transferencias[n.i] = ja ? ja.id : NOVO_INVEST + nomeCx;
          c.investir[n.i] = mov;
        } else if (invs.length) {
          c.transferencias[n.i] = invs[0].id;
          c.investir[n.i] = mov;
        } else {
          c.dicas[n.i] = `Parece ${mov === 'aporte' ? 'aplicação' : 'resgate'} — cadastre o investimento na aba Investimentos para virar ${mov}.`;
        }
        c.selecionados.add(n.i);
      } else if (conta && !['cartao', 'investimento'].includes(conta.tipo) && (ec = entreContasPara(conta, n.linha, paresUsados))) {
        c.entre[n.i] = ec;
        if (ec.forte) {
          c.transferencias[n.i] = ec.conta.id;
          if (ec.par) paresUsados.add(ec.par);
        } else {
          c.dicas[n.i] = ec.valor
            ? `Mesmo valor em ${ec.conta.nome} no mesmo dia — se for transferência entre suas contas, escolha a conta.`
            : 'O nome bate, mas banco e valor não — se for entre suas contas, escolha a conta.';
        }
        c.selecionados.add(n.i);
      } else if (pagamento) {
        c.dicas[n.i] = conta && conta.tipo === 'cartao'
          ? 'Pagamento da fatura — já entra pela conta corrente; deixe desmarcado.'
          : 'Parece pagamento de fatura — cadastre o cartão em Contas e cadastros para virar transferência.';
      } else {
        c.selecionados.add(n.i);
      }
    });
  }

  /* ---------- PDF por IA (Edge Function "ler-pdf" no Supabase) ---------- */
  function pdfDisponivel() {
    return Boolean(window.HC.nuvem && window.HC.nuvem.ativo && store.slotSessao);
  }

  function arquivoEmBase64(arquivo) {
    return new Promise((ok, falha) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(',')[1] || '');
      r.onerror = () => falha(new Error('Não consegui ler esse arquivo.'));
      r.readAsDataURL(arquivo);
    });
  }

  /* PDF com senha: abre no próprio aparelho (pdf.js) e manda só o texto à IA.
     A senha nunca sai do aparelho e não é guardada. */
  const PDFJS_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/';
  let pdfjsPromessa = null;
  function carregarPdfjs() {
    if (!pdfjsPromessa) {
      pdfjsPromessa = import(`${PDFJS_BASE}pdf.min.mjs`).then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}pdf.worker.min.mjs`;
        return lib;
      }).catch((err) => {
        pdfjsPromessa = null;
        throw new Error('Não consegui carregar o leitor de PDF. Confira a internet e tente de novo.');
      });
    }
    return pdfjsPromessa;
  }

  function pdfProtegido(bytes) {
    // Procura "/Encrypt" no arquivo (PDFs com senha ou restrição)
    const alvo = [47, 69, 110, 99, 114, 121, 112, 116];
    outer: for (let i = 0; i <= bytes.length - alvo.length; i++) {
      for (let k = 0; k < alvo.length; k++) if (bytes[i + k] !== alvo[k]) continue outer;
      return true;
    }
    return false;
  }

  function pedirSenhaPdf(nomeArquivo, errou) {
    return new Promise((resolve) => {
      let respondido = false;
      ui.modal({
        titulo: 'PDF protegido por senha',
        subtitulo: nomeArquivo,
        largura: 'max-w-md',
        corpo: `
          <form data-senha-pdf class="space-y-4" novalidate>
            <p class="text-xs text-white/65 leading-relaxed">Bancos costumam usar os primeiros dígitos do CPF. O arquivo é aberto aqui no aparelho: a senha não é enviada nem guardada.</p>
            <label class="block"><span class="hc-label">Senha do PDF</span>
              <input name="senha" type="password" class="hc-field" autocomplete="off" inputmode="text" data-foco></label>
            ${errou ? '<p class="text-xs text-rose-300" role="alert">Senha incorreta. Tente de novo.</p>' : ''}
            <div class="flex justify-end gap-2">
              <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
              <button type="submit" class="hc-btn hc-btn-accent">Abrir PDF</button>
            </div>
          </form>`,
        aoFechar: () => { if (!respondido) { respondido = true; resolve(null); } },
        aoMontar: (painel, fechar) => {
          const form = painel.querySelector('[data-senha-pdf]');
          form.addEventListener('submit', (e) => {
            e.preventDefault();
            const senha = form.elements.senha.value;
            if (!senha) return;
            respondido = true;
            resolve(senha);
            fechar();
          });
          painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        },
      });
    });
  }

  /** Abre o PDF (pedindo a senha se precisar) e devolve o texto, linha a linha, de todas as páginas. */
  async function textoDoPdfProtegido(bytes, nomeArquivo) {
    const lib = await carregarPdfjs();
    let senha;
    let errou = false;
    let doc = null;
    while (!doc) {
      try {
        doc = await lib.getDocument({ data: bytes.slice(), password: senha, isEvalSupported: false }).promise;
      } catch (err) {
        if (err && err.name === 'PasswordException') {
          senha = await pedirSenhaPdf(nomeArquivo, errou);
          if (senha == null) throw new Error('Leitura cancelada.');
          errou = true;
          continue;
        }
        throw new Error('Não consegui abrir esse PDF.');
      }
    }
    const paginas = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      const conteudo = await pagina.getTextContent();
      const linhas = new Map();
      conteudo.items.forEach((it) => {
        if (!it.str || !it.str.trim()) return;
        const y = Math.round(it.transform[5] / 3);
        if (!linhas.has(y)) linhas.set(y, []);
        linhas.get(y).push({ x: it.transform[4], s: it.str });
      });
      const texto = [...linhas.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([, itens]) => itens.sort((a, b) => a.x - b.x).map((i) => i.s.trim()).join('  '))
        .join('\n');
      paginas.push(`--- Página ${n} ---\n${texto}`);
    }
    await doc.destroy();
    const total = paginas.join('\n\n');
    if (total.replace(/--- Página \d+ ---/g, '').trim().length < 20) {
      throw new Error('Esse PDF é só imagem (escaneado). Exporte o extrato em OFX, CSV ou PDF sem senha.');
    }
    return total;
  }

  async function lerPdfComIA(arquivo, tipo) {
    if (!pdfDisponivel()) throw new Error('A leitura de PDF por IA funciona com o login na nuvem. Aqui, exporte o extrato em OFX ou CSV.');
    if (arquivo.size > 15 * 1024 * 1024) throw new Error('PDF grande demais (máx. 15 MB).');
    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    const corpo = { tipo };
    if (pdfProtegido(bytes)) corpo.texto = await textoDoPdfProtegido(bytes, arquivo.name);
    else corpo.pdf = await arquivoEmBase64(arquivo);
    const { data, error } = await window.HC.nuvem.cliente.functions.invoke('ler-pdf', { body: corpo });
    if (error) {
      let msg = '';
      try { msg = (await error.context.json()).erro; } catch (e) { /* sem corpo */ }
      if (!msg && ((error.context && error.context.status === 404) || /not found|404/i.test(String(error.message)))) msg = 'A função de leitura de PDF ainda não foi instalada no Supabase.';
      throw new Error(msg || 'Não consegui ler o PDF agora. Tente de novo em instantes.');
    }
    if (data && data.erro) throw new Error(data.erro);
    const ocorrencias = {};
    // Fatura: cada compra conta no mês do vencimento; a data da compra fica em dataCompra
    const vencimento = tipo === 'fatura' && data && util.validaISO(data.vencimento) ? data.vencimento : null;
    const linhas = ((data && data.lancamentos) || []).map((l) => {
      const valor = Math.round(Number(l.valor) * 100);
      const descricao = String(l.descricao || 'Sem descrição');
      const base = `${l.data}|${valor}|${util.chaveDescricao(descricao)}`;
      ocorrencias[base] = (ocorrencias[base] || 0) + 1;
      // A data fica a da compra; a simulação leva tudo para o vencimento (recalcularConciliacao)
      return { data: l.data, descricao, valor, ref: `pdf:${base}#${ocorrencias[base]}` };
    }).filter((l) => util.validaISO(l.data) && l.valor);
    const total = Number(data && data.total);
    return { formato: 'pdf', linhas, vencimento, total: Number.isFinite(total) && total > 0 ? Math.round(total * 100) : null };
  }

  /**
   * Fatura de cartão: todas as compras contam no mês do vencimento (a data da compra fica guardada).
   * Usa o vencimento lido do PDF; sem ele, estima o mês seguinte à última compra (a pessoa confere).
   */
  function definirVencimento(c, conta, lido) {
    if (!conta || conta.tipo !== 'cartao') return;
    if (util.validaISO(lido)) { c.vencimento = lido; c.vencimentoEstimado = false; return; }
    const datas = c.brutas.map((l) => l.data).filter((d) => util.validaISO(d)).sort();
    if (!datas.length) return;
    const [a, m] = datas[datas.length - 1].split('-').map(Number);
    const prox = m === 12 ? [a + 1, 1] : [a, m + 1];
    const mesVenc = `${prox[0]}-${String(prox[1]).padStart(2, '0')}`;
    const dia = Math.min(conta.vencDia || 10, Number(util.ultimoDiaMes(mesVenc).slice(8)));
    c.vencimento = `${mesVenc}-${String(dia).padStart(2, '0')}`;
    c.vencimentoEstimado = true;
  }

  async function analisarExtrato(form) {
    const contaId = form.elements.conta.value;
    const arquivo = form.elements.arquivo.files[0];
    let texto = String(form.elements.colar.value || '').trim();
    let nome = 'Conteúdo colado';
    if (!contaId) { ctx.toast('Escolha a conta do extrato.'); return; }
    if (arquivo) {
      if (/\.pdf$/i.test(arquivo.name) || arquivo.type === 'application/pdf') {
        const conta = store.conta(contaId);
        const botao = form.querySelector('button[type="submit"]');
        botao.disabled = true;
        const rotulo = botao.textContent;
        botao.textContent = 'Lendo o PDF com IA…';
        try {
          const lido = await lerPdfComIA(arquivo, conta && conta.tipo === 'cartao' ? 'fatura' : 'extrato');
          if (!lido.linhas.length) { ctx.toast('A IA não encontrou lançamentos nesse PDF.'); return; }
          estado.conc = { contaId, nome: arquivo.name, formato: 'pdf', brutas: lido.linhas, inverter: false, totalDocumento: lido.total };
          definirVencimento(estado.conc, conta, lido.vencimento);
          recalcularConciliacao();
          render(false);
          ctx.viewport.scrollTop = 0;
        } catch (err) {
          ctx.toast(err.message);
        } finally {
          botao.disabled = false;
          botao.textContent = rotulo;
        }
        return;
      }
      try {
        texto = await ui.lerArquivoTexto(arquivo);
      } catch (err) {
        ctx.toast('Não consegui ler esse arquivo.');
        return;
      }
      nome = arquivo.name;
    }
    if (!texto) { ctx.toast('Escolha um arquivo OFX/CSV ou cole o conteúdo do extrato.'); return; }
    const lido = lerExtrato(texto);
    if (!lido.linhas.length) {
      ctx.toast('Não encontrei lançamentos. Confira se é OFX ou CSV com data, descrição e valor.');
      return;
    }
    const conta = store.conta(contaId);
    const positivos = lido.linhas.filter((l) => l.valor > 0).length;
    // Faturas em CSV (ex.: Nubank) trazem gastos como valores positivos
    const inverter = lido.formato === 'csv' && conta && conta.tipo === 'cartao' && positivos > lido.linhas.length / 2;
    estado.conc = { contaId, nome, formato: lido.formato, brutas: lido.linhas, inverter };
    definirVencimento(estado.conc, conta, null);
    recalcularConciliacao();
    render(false);
    ctx.viewport.scrollTop = 0;
  }

  /** Descrição do lançamento com a parcela que o extrato mostra e ele ainda não tem (ou null). */
  function parcelaQueFalta(e) {
    const p = lerParcela(e.linha.descricao, e.linha.dataCompra || e.linha.data);
    if (!p || lerParcela(e.t.descricao, e.t.dataCompra || e.t.data)) return null;
    return `${e.t.descricao} ${String(p.n).padStart(2, '0')}/${String(p.total).padStart(2, '0')}`;
  }

  function aplicarConciliacao() {
    const c = estado.conc;
    if (!c) return;
    const conta = store.conta(c.contaId);
    const escopo = conta ? conta.dono : 'casal';
    let nConciliados = 0;
    let nNovos = 0;
    let nMovidos = 0;
    let nParcelas = 0;
    let nJuntados = 0;
    const trocar = c.trocarRecarga ? recargasParaTrocar(c) : [];
    store.emLote(() => {
      trocar.forEach((t) => store.removerTransacao(t.id));
      c.resultado.encontrados.forEach((e) => {
        const t = store.transacao(e.t.id);
        if (!t) return;
        // Fatura: a compra passa a contar no mês da fatura (a data real da compra fica guardada)
        const mudaMes = e.linha.dataCompra && t.data !== e.linha.data
          ? { data: e.linha.data, dataCompra: t.dataCompra || e.linha.dataCompra }
          : null;
        // Fatura lida de novo trazendo a parcela ("03/10") que o lançamento não tinha: acrescenta na descrição
        const novaDesc = parcelaQueFalta(e);
        const refs = refsAoConciliar(t, c.contaId, e.linha.ref);
        const refNovo = Object.keys(refs).some((k) => (refs[k] || null) !== (t[k] || null));
        if (e.jaConciliado && !mudaMes && !novaDesc && !refNovo) return;
        store.salvarTransacao(Object.assign({}, t, { status: 'conciliado' }, refs, mudaMes || {}, novaDesc ? { descricao: novaDesc } : {}));
        if (!e.jaConciliado) nConciliados += 1;
        else if (mudaMes) nMovidos += 1;
        if (novaDesc) nParcelas += 1;
      });
      c.resultado.novos.forEach((n) => {
        if (!c.selecionados.has(n.i)) return;
        const l = n.linha;
        const destino = destinoReal(c.transferencias && c.transferencias[n.i], store.conta(c.contaId), l.data);
        if (destino) {
          // Entrada (resgate, Pix recebido de outra conta sua): o dinheiro veio do destino escolhido
          const entrada = l.valor > 0;
          const ec = c.entre && c.entre[n.i];
          const par = ec && ec.par && ec.conta.id === destino ? store.transacao(ec.par) : null;
          const sentido = { contaId: entrada ? destino : c.contaId, contaDestinoId: entrada ? c.contaId : destino };
          if (par) {
            // O outro lado já foi importado como saída/entrada comum: vira esta transferência (não infla os totais)
            store.salvarTransacao(Object.assign({}, par, sentido, {
              tipo: 'transferencia', categoria: null, entidadeId: null, escopo, status: 'conciliado',
            }, par.importRef
              ? { importConta: destino, importRef: par.importRef, importRef2: l.ref || null }
              : { importConta: c.contaId, importRef: l.ref || null, importRef2: null }));
            nJuntados += 1;
            return;
          }
          store.salvarTransacao(Object.assign({
            tipo: 'transferencia', valor: Math.abs(l.valor), data: l.data, descricao: l.descricao, escopo, autor: ctx.perfil,
            status: 'conciliado', origem: 'importacao', importRef: l.ref || null, importConta: c.contaId,
          }, sentido));
          nNovos += 1;
          return;
        }
        const tipo = l.valor < 0 ? 'despesa' : 'receita';
        const categoria = c.categorias[n.i] || store.sugerirCategoria(l.descricao, tipo);
        const escopoLinha = (c.escopos && c.escopos[n.i]) || escopo;
        const ent = store.sugerirEntidade(categoria, escopoLinha);
        store.salvarTransacao({
          tipo, valor: Math.abs(l.valor), data: l.data, dataCompra: l.dataCompra || null, descricao: l.descricao, categoria,
          contaId: c.contaId, entidadeId: ent ? ent.id : null, escopo: escopoLinha, autor: ctx.perfil,
          status: 'conciliado', origem: 'importacao', importRef: l.ref || null,
        });
        if (c.categoriasTocadas.has(n.i)) store.aprender(l.descricao, categoria);
        nNovos += 1;
      });
      // Vale: o mês cujo crédito real entrou não deve ganhar recarga estimada depois
      const rec = conta && conta.tipo === 'beneficio' && conta.recarga;
      if (rec) {
        const meses = c.resultado.novos.filter((n) => c.selecionados.has(n.i) && n.linha.valor > 0).map((n) => util.mesDe(n.linha.data)).sort();
        const ultimo = meses[meses.length - 1];
        if (ultimo && !(rec.ultimoMes && rec.ultimoMes >= ultimo)) store.salvarConta(Object.assign({}, conta, { recarga: Object.assign({}, rec, { ultimoMes: ultimo }) }));
      }
    });
    acertarSaldoInicial(); // caixinhas criadas nesta importação
    const mesFinal = util.mesDe(c.resultado.fim);
    estado.conc = null;
    estado.aba = 'lancamentos';
    estado.mes = mesFinal;
    estado.filtro = Object.assign(filtroVazio(), { conta: c.contaId });
    render(false);
    ctx.viewport.scrollTop = 0;
    if (store.atualizarParciaisMetas) store.atualizarParciaisMetas(); // aportes novos entram nas metas
    ctx.toast(`Conciliação aplicada: ${plural(nConciliados, 'conciliado', 'conciliados')}, ${plural(nNovos, 'novo importado', 'novos importados')}${nMovidos ? `, ${plural(nMovidos, 'movido', 'movidos')} para o mês da fatura` : ''}${nParcelas ? `, ${plural(nParcelas, 'parcela identificada', 'parcelas identificadas')}` : ''}${nJuntados ? `, ${plural(nJuntados, 'transferência juntada', 'transferências juntadas')} com a outra conta` : ''}${trocar.length ? `, ${plural(trocar.length, 'recarga estimada trocada', 'recargas estimadas trocadas')} pelo valor real` : ''}.`);
  }

  /* ------------------------------------------------------------------------
     RENDERIZAÇÃO
     ------------------------------------------------------------------------ */
  function render(entrada) {
    const vp = ctx.viewport;
    const rolagem = vp.scrollTop;
    vp.innerHTML = `<div id="fin-root" class="${entrada ? 'module-enter ' : ''}space-y-4">${htmlCabecalho()}${htmlAba()}</div>`;
    raiz = vp.querySelector('#fin-root');
    ligarEventos();
    vp.scrollTop = entrada ? 0 : rolagem;
    estado.destaque = null;
  }

  function atualizarLista() {
    const alvo = raiz && raiz.querySelector('#fin-lista');
    if (alvo) alvo.innerHTML = htmlLista();
  }

  function htmlCabecalho() {
    const comMes = estado.aba === 'lancamentos' || estado.aba === 'categorias';
    const pendentes = store.pendentes(ctx.perfil);
    return `
      <div class="hc-panel p-2 sm:p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div class="hc-tabs" role="tablist" aria-label="Seções do Financeiro">
          ${ABAS.map((a) => `
            <button type="button" role="tab" class="hc-tab" aria-selected="${a.id === estado.aba}" data-acao="aba" data-valor="${a.id}">
              ${esc(a.nome)}${a.id === 'lancamentos' && pendentes ? `<span class="hc-tab-badge" title="${plural(pendentes, 'lançamento pendente', 'lançamentos pendentes')}">${pendentes > 99 ? '99+' : pendentes}</span>` : ''}
            </button>`).join('')}
        </div>
        ${comMes ? `
          <div class="flex items-center gap-1.5 pl-1">
            <button type="button" class="hc-icon-btn" data-acao="mes" data-valor="-1" aria-label="Mês anterior">${ui.icone('esq')}</button>
            <span class="text-[13px] font-semibold text-white min-w-[9.5rem] text-center" aria-live="polite">${esc(util.nomeMes(estado.mes))}</span>
            <button type="button" class="hc-icon-btn" data-acao="mes" data-valor="1" aria-label="Próximo mês">${ui.icone('dir')}</button>
            ${estado.mes !== util.mesAtual() ? '<button type="button" class="hc-btn hc-btn-sm" data-acao="mes-atual">Mês atual</button>' : ''}
          </div>` : ''}
      </div>`;
  }

  function htmlAba() {
    if (!store.contas().length && estado.aba !== 'cadastros') return htmlBoasVindas();
    if (estado.aba === 'categorias') return htmlAbaCategorias();
    if (estado.conc) return htmlResultadoConciliacao(); // simulação da importação (aberta pela conta)
    if (estado.aba === 'cartoes') return htmlAbaCartoes();
    if (estado.aba === 'geral') return htmlAbaGeral();
    if (estado.aba === 'cadastros') return htmlAbaCadastros();
    return htmlAbaLancamentos();
  }

  function htmlBoasVindas() {
    const passos = [
      ['Contas e cartões', 'Cadastre onde o dinheiro mora: conta conjunta, contas individuais, cartões e carteira.'],
      ['Lance no dia a dia', 'Escreva como fala — "mercado 230 ontem cartão". O Home Center entende valor, data, conta e categoria.'],
      ['Importe pela conta', 'Em Contas e cadastros, toque na conta e importe o extrato ou a fatura (OFX, CSV ou PDF): ele marca o que bate e mostra o que escapou.'],
    ];
    return `
      <section class="hc-panel p-6 sm:p-8">
        <div class="max-w-2xl">
          <span class="hc-chip hc-chip-accent">Onda 1 · Núcleo</span>
          <h2 class="text-xl sm:text-2xl font-bold text-white mt-3 tracking-tight">Vamos montar o livro-razão do casal</h2>
          <p class="text-sm text-white/65 mt-2 leading-relaxed">Toda movimentação entra uma única vez aqui e depois alimenta os outros módulos. Comece pelas contas e cartões que vocês usam — ou explore antes com dados de exemplo (dá para remover tudo depois em <b class="text-white/85">Contas e cadastros</b>).</p>
          <div class="flex flex-wrap gap-2.5 mt-5">
            <button type="button" class="hc-btn hc-btn-accent !py-2.5" data-acao="nova-conta">${ui.icone('mais')} Cadastrar primeira conta</button>
            <button type="button" class="hc-btn !py-2.5" data-acao="exemplo-carregar">Explorar com dados de exemplo</button>
          </div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3.5 mt-7">
          ${passos.map(([titulo, texto], i) => `
            <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
              <div class="w-7 h-7 rounded-lg hc-accent-pill text-xs font-bold flex items-center justify-center mb-3">0${i + 1}</div>
              <h3 class="text-sm font-semibold text-white">${titulo}</h3>
              <p class="text-xs text-white/60 mt-1.5 leading-relaxed">${texto}</p>
            </div>`).join('')}
        </div>
      </section>`;
  }

  function htmlKpis() {
    const r = store.resumo(ctx.perfil, estado.mes);
    const pct = r.meta ? Math.round((r.saidas / r.meta) * 100) : null;
    const corMeta = pct == null ? '' : pct > 100 ? '#FB7185' : pct >= 90 ? '#FBBF24' : 'var(--hc-accent)';
    const card = (rotulo, valor, nota, extra) => `
      <div class="hc-panel hc-panel-interactive p-4 sm:p-5">
        <div class="text-xs text-white/55">${rotulo}</div>
        <div class="text-xl sm:text-2xl font-bold text-white mt-2 tracking-tight">${valor}</div>
        ${extra || ''}
        <div class="text-[11px] text-white/50 mt-1.5">${nota}</div>
      </div>`;
    return `
      <div class="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-3.5">
        ${card('Entradas do mês', `<span class="hc-money text-emerald-300">${brl(r.entradas)}</span>`, plural(r.qtdEntradas, 'lançamento', 'lançamentos'))}
        ${card('Saídas do mês', `<span class="hc-money">${brl(r.saidas)}</span>`,
          r.meta ? `${pct}% da meta de <span class="hc-money">${brl(r.meta)}</span>` : 'Sem meta — defina em Contas e cadastros',
          r.meta ? `<div class="hc-progress mt-2.5" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(pct, 100)}" aria-label="Uso da meta"><span style="width:${Math.min(pct, 100)}%;background:${corMeta}"></span></div>` : '')}
        ${card('Resultado do mês', `<span class="hc-money ${r.resultado < 0 ? 'text-rose-300' : 'text-white'}">${r.resultado < 0 ? '−' : ''}${brl(Math.abs(r.resultado))}</span>`, 'Entradas − saídas (sem transferências)')}
        ${card('Saldo em contas', `<span class="hc-money">${r.saldoContas < 0 ? '−' : ''}${brl(Math.abs(r.saldoContas))}</span>`,
          r.pendentes ? `<span class="text-amber-300">${plural(r.pendentes, 'lançamento pendente', 'lançamentos pendentes')}</span>` : `${plural(r.qtdContas, 'conta visível', 'contas visíveis')} · tudo conciliado`)}
      </div>`;
  }

  /* ---------- Aba: Lançamentos ---------- */
  /* ------------------------------------------------------------------------
     VISÃO GERAL: resultado + previsão, contas, cartões, próximos dias, top 5
     ------------------------------------------------------------------------ */
  // Categorias de gasto do dia a dia (não viram "conta fixa" prevista)
  const NAO_FIXAS = new Set(['mercado', 'alimentacao', 'combustivel', 'transporte', 'compras', 'lazer', 'presentes', 'cuidados', 'outros']);
  const diaNoMes = (mes, dia) => {
    const ultimo = Number(util.ultimoDiaMes(mes).slice(8));
    return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
  };

  /**
   * Contas fixas que se repetem todo mês (aluguel, internet, escola...), achadas no histórico:
   * mesma descrição em pelo menos 2 dos últimos 3 meses (incluindo o mês passado), no máximo 2 por mês
   * e valor parecido. A previsão usa o valor e o dia do mês passado. Some quando o lançamento do mês chega.
   */
  function contasFixasPrevistas() {
    const mesAtual = util.mesAtual();
    const anteriores = [1, 2, 3].map((k) => util.addMeses(mesAtual, -k));
    const grupos = new Map();
    store.transacoesVisiveis(ctx.perfil).forEach((t) => {
      if (t.tipo !== 'despesa' || NAO_FIXAS.has(t.categoria)) return;
      const conta = store.conta(t.contaId);
      if (!conta || ['cartao', 'investimento'].includes(conta.tipo)) return; // no cartão entra pela fatura
      const k = util.chaveDescricao(t.descricao);
      if (!k) return;
      const mes = util.mesDe(t.data);
      if (mes < anteriores[2] || mes > util.addMeses(mesAtual, 1)) return;
      if (!grupos.has(k)) grupos.set(k, new Map());
      const g = grupos.get(k);
      if (!g.has(mes)) g.set(mes, []);
      g.get(mes).push(t);
    });
    const previstas = [];
    grupos.forEach((porMes) => {
      const ultimoMes = porMes.get(anteriores[0]);
      if (!ultimoMes) return;
      const meses = anteriores.filter((m) => porMes.has(m));
      if (meses.length < 2 || meses.some((m) => porMes.get(m).length > 2)) return;
      const valores = meses.map((m) => porMes.get(m).reduce((s, t) => Math.max(s, t.valor), 0));
      if (Math.max(...valores) > Math.min(...valores) * 1.6) return;
      const base = ultimoMes.slice().sort((a, b) => b.data.localeCompare(a.data))[0];
      const dia = Number(base.data.slice(8));
      [mesAtual, util.addMeses(mesAtual, 1)].forEach((mes) => {
        if (porMes.has(mes)) return; // já lançada (paga ou pendente) neste mês
        previstas.push({
          data: diaNoMes(mes, dia), titulo: base.descricao, valor: base.valor, tipo: 'saida', previsto: true,
          sub: `Prevista · ${store.nomeCategoria(base.categoria)} · como em ${util.nomeMes(anteriores[0]).split(' ')[0].toLowerCase()}`,
          icone: 'relogio', contaId: base.contaId,
        });
      });
    });
    return previstas;
  }

  /** Fatura que vence num mês (o que foi lançado no cartão com data naquele mês) e se já foi paga. */
  function vencimentosCartoes(cartoes) {
    const mesAtual = util.mesAtual();
    const eventos = [];
    cartoes.forEach((c) => {
      if (!c.vencDia) return;
      [util.addMeses(mesAtual, -1), mesAtual, util.addMeses(mesAtual, 1)].forEach((mes) => {
        const data = diaNoMes(mes, c.vencDia);
        const valor = Math.max(0, faturaDoMes([c.id], mes));
        // pagamento = transferência para o cartão perto do vencimento
        const pago = store.transacoesVisiveis(ctx.perfil).some((t) => t.tipo === 'transferencia' && t.contaDestinoId === c.id
          && Math.abs(util.diffDias(t.data, data)) <= 12);
        if (!valor && mes !== mesAtual) return;
        eventos.push({ data, titulo: `Fatura ${c.nome}`, sub: pago ? 'Fatura paga' : `Vencimento do cartão · dia ${c.vencDia}`, valor, tipo: 'saida', pago, icone: 'cartao', cartaoId: c.id });
      });
    });
    return eventos;
  }

  /** Tudo que entra ou sai daqui até "ate": lançamentos pendentes, faturas e contas fixas previstas. */
  function eventosAte(ate) {
    const hoje = util.hoje();
    const contas = new Set(contasDoPerfil().filter((c) => !['cartao', 'investimento'].includes(c.tipo)).map((c) => c.id));
    const cartoes = contasDoPerfil().filter((c) => c.tipo === 'cartao');
    const ev = [];
    store.transacoesVisiveis(ctx.perfil).forEach((t) => {
      if (t.tipo === 'transferencia' || !contas.has(t.contaId) || t.data < hoje || t.data > ate) return;
      if (t.status !== 'pendente' && t.data <= hoje) return;
      ev.push({
        data: t.data, titulo: t.descricao || store.nomeCategoria(t.categoria), valor: t.valor, tipo: t.tipo === 'receita' ? 'entrada' : 'saida',
        sub: `${t.origem === 'recarga' ? 'Crédito do vale' : t.tipo === 'receita' ? 'A receber' : 'Conta a pagar'} · ${(store.conta(t.contaId) || {}).nome || ''}`,
        icone: t.tipo === 'receita' ? 'entrada' : 'recibo', transacaoId: t.id,
      });
    });
    vencimentosCartoes(cartoes).forEach((e) => { if (e.data >= hoje && e.data <= ate) ev.push(e); });
    contasFixasPrevistas().forEach((e) => { if (e.data >= hoje && e.data <= ate && (!e.contaId || contas.has(e.contaId))) ev.push(e); });
    return ev.sort((a, b) => a.data.localeCompare(b.data) || (a.tipo === 'entrada' ? -1 : 1));
  }

  function htmlAbaGeral() {
    const hoje = util.hoje();
    const mes = util.mesAtual();
    const fimMes = util.ultimoDiaMes(mes);
    const visiveis = store.contasVisiveis(ctx.perfil);
    const contas = contasDoPerfil().filter((c) => !['cartao', 'investimento'].includes(c.tipo)); // no pessoal, só as suas
    const cartoes = visiveis.filter((c) => c.tipo === 'cartao'); // cartões do casal aparecem com a sua parte
    const txMes = store.transacoesVisiveis(ctx.perfil).filter((t) => t.data.startsWith(mes) && t.tipo !== 'transferencia');

    /* ---- Resultado do mês + previsão para o fim do mês ---- */
    // inclui, na visão do casal, o que cada um transferiu da conta pessoal para a conta do casal
    const ateHoje = store.transacoesDoResultado(ctx.perfil).filter((t) => t.data.startsWith(mes) && t.data <= hoje);
    const tipoAqui = (t) => store.tipoNoPerfil(t, ctx.perfil);
    const entradas = ateHoje.filter((t) => tipoAqui(t) === 'receita').reduce((s, t) => s + vp(t), 0);
    const saidas = ateHoje.filter((t) => tipoAqui(t) === 'despesa').reduce((s, t) => s + vp(t), 0);
    const resultado = entradas - saidas;
    const saldoHoje = contas.reduce((s, c) => s + store.saldoContaAte(c.id, hoje), 0);
    // o que já tem data até hoje já está no saldo; faturas pagas não contam de novo
    const futuros = eventosAte(fimMes).filter((e) => !e.pago && !(e.transacaoId && e.data <= hoje));
    const vaiEntrar = futuros.filter((e) => e.tipo === 'entrada').reduce((s, e) => s + e.valor, 0);
    const vaiSair = futuros.filter((e) => e.tipo === 'saida').reduce((s, e) => s + e.valor, 0);
    const previsto = saldoHoje + vaiEntrar - vaiSair;
    const meta = Number(store.resumo(ctx.perfil, mes).meta) || 0;
    const diasRestantes = Math.max(1, util.diffDias(fimMes, hoje) + 1);
    const sobraMeta = meta - txMes.filter((t) => t.tipo === 'despesa').reduce((s, t) => s + vp(t), 0);
    const pctMeta = meta ? Math.min(100, ((meta - sobraMeta) / meta) * 100) : 0;
    const linhaPrev = (rotulo, valor, cor) => `
      <div class="flex items-center justify-between gap-3 py-1.5">
        <span class="text-[12.5px] text-white/60">${rotulo}</span>
        <span class="hc-money text-[13px] font-semibold ${cor}">${valor}</span>
      </div>`;
    const blocoResultado = `
      <section class="hc-panel p-5 sm:p-6">
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div class="min-w-0">
            <h2 class="text-sm font-medium text-white/70">Resultado de ${esc(util.nomeMes(mes).split(' ')[0].toLowerCase())} até hoje</h2>
            ${ctx.perfil !== 'casal' ? `<p class="text-[11px] text-white/45">Só o que é seu + ${Math.round(store.parteNoCasal(ctx.perfil) * 100)}% dos gastos do casal · entradas do casal não contam</p>` : ''}
            <div class="hc-money text-2xl sm:text-3xl font-bold tracking-tight mt-1 ${resultado < 0 ? 'text-rose-300' : 'text-white'}">${resultado < 0 ? '−' : resultado > 0 ? '+' : ''}${brl(Math.abs(resultado))}</div>
            <div class="grid grid-cols-2 gap-3 mt-4">
              <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
                <span class="block text-[11px] text-white/55">Entradas</span>
                <span class="hc-money block text-[15px] font-semibold text-emerald-300">${brl(entradas)}</span>
              </div>
              <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
                <span class="block text-[11px] text-white/55">Saídas</span>
                <span class="hc-money block text-[15px] font-semibold text-white">${brl(saidas)}</span>
              </div>
            </div>
            ${meta ? `
              <div class="mt-4">
                <div class="flex items-center justify-between text-[11.5px] text-white/55">
                  <span>Meta de gastos · <span class="hc-money">${brl(meta)}</span></span>
                  <span class="font-semibold ${sobraMeta < 0 ? 'text-rose-300' : 'text-white/80'}">${Math.round(pctMeta)}%</span>
                </div>
                <div class="hc-progress mt-1.5"><span style="width:${pctMeta.toFixed(1)}%;${sobraMeta < 0 ? 'background:#fb7185' : ''}"></span></div>
                <p class="text-[11.5px] text-white/55 mt-1.5">${sobraMeta >= 0 ? `Ainda pode gastar <b class="hc-money text-white">${brl(sobraMeta)}</b> · <span class="hc-money">${brl(Math.floor(sobraMeta / diasRestantes))}</span> por dia até o fim do mês` : `Passou <b class="hc-money text-rose-300">${brl(-sobraMeta)}</b> da meta`}</p>
              </div>` : ''}
          </div>
          <div class="min-w-0 lg:border-l lg:border-white/[0.08] lg:pl-6">
            <h2 class="text-sm font-medium text-white/70">Previsão para ${esc(util.fmtData(fimMes))}</h2>
            <div class="hc-money text-2xl sm:text-3xl font-bold tracking-tight mt-1 ${previsto < 0 ? 'text-rose-300' : 'hc-accent-text'}">${previsto < 0 ? '−' : ''}${brl(Math.abs(previsto))}</div>
            <div class="mt-3 divide-y divide-white/[0.06]">
              ${linhaPrev('Saldo nas contas hoje', `${saldoHoje < 0 ? '−' : ''}${brl(Math.abs(saldoHoje))}`, 'text-white')}
              ${linhaPrev('Ainda vai entrar', `+${brl(vaiEntrar)}`, 'text-emerald-300')}
              ${linhaPrev('Ainda vai sair <span class="text-white/40">(contas, faturas e fixas previstas)</span>', `−${brl(vaiSair)}`, 'text-rose-300')}
            </div>
          </div>
        </div>
      </section>`;

    /* ---- Contas bancárias ---- */
    const ultimaImport = (id) => store.transacoes().filter((t) => t.origem === 'importacao' && (t.contaId === id || t.contaDestinoId === id))
      .reduce((m, t) => (t.data > m ? t.data : m), '');
    const totalContas = contas.reduce((s, c) => s + store.saldoContaAte(c.id, hoje), 0);
    /* ---- Bancos: prédio com o total na fachada e os bancos em órbita; ao lado, o detalhe ---- */
    const grupos = gruposBancos(contas, ctx.perfil, mes, hoje);
    if (estado.bancoGeral && !grupos.some((g) => g.chave === estado.bancoGeral)) estado.bancoGeral = null;
    const gSel = grupos.find((g) => g.chave === estado.bancoGeral) || null;
    const fachada = gSel ? gSel.saldo : totalContas;
    const maxSaldo = Math.max(1, ...grupos.map((g) => Math.abs(g.saldo)));
    const detalhe = gSel ? `
        <div class="flex items-center gap-3">
          ${htmlSeloBanco(gSel.nome, gSel.banco, 'hc-selo-lg')}
          <div class="min-w-0">
            <p class="text-sm font-semibold text-white truncate">${esc(gSel.nome)}</p>
            <p class="text-[11px] text-white/50">${plural(gSel.contas.length, 'conta', 'contas')} · toque de novo para ver todos</p>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2.5 mt-4">
          <div class="hc-geral-mini"><span>Entrou em ${esc(util.nomeMes(mes).split(' ')[0].toLowerCase())}</span><b class="hc-money text-emerald-300">+${brl(gSel.ent)}</b></div>
          <div class="hc-geral-mini"><span>Saiu em ${esc(util.nomeMes(mes).split(' ')[0].toLowerCase())}</span><b class="hc-money text-rose-300">−${brl(gSel.sai)}</b></div>
        </div>
        <div class="mt-3 space-y-1.5">
          ${gSel.contas.map((c) => {
            const saldo = store.saldoContaAte(c.id, hoje);
            const imp = ultimaImport(c.id);
            const dias = imp ? util.diffDias(hoje, imp) : null;
            return `
              <button type="button" class="hc-geral-linha" data-acao="editar-conta" data-id="${esc(c.id)}">
                <span class="hc-row-ico">${ui.icone(ICONE_CONTA[c.tipo] || 'banco')}</span>
                <span class="min-w-0 flex-1 text-left">
                  <span class="block text-[13px] font-medium text-white truncate">${esc(c.nome)}</span>
                  <span class="block text-[11px] ${dias !== null && dias > 20 ? 'text-amber-300' : 'text-white/45'} truncate">${esc(nomePerfil(c.dono))} · ${imp ? `extrato até ${esc(util.fmtData(imp).slice(0, 5))}${dias > 20 ? ' · importe de novo' : ''}` : 'sem extrato importado'}</span>
                </span>
                <span class="hc-money text-[13px] font-semibold shrink-0 ${saldo < 0 ? 'text-rose-300' : 'text-white'}">${saldo < 0 ? '−' : ''}${brl(Math.abs(saldo))}</span>
              </button>`;
          }).join('')}
        </div>` : `
        <p class="text-[11px] uppercase tracking-wider text-white/45">Onde está o dinheiro</p>
        <div class="mt-3 space-y-3">
          ${grupos.map((g) => {
            const imp = g.contas.map((c) => ultimaImport(c.id)).filter(Boolean).sort().pop();
            const velho = imp && util.diffDias(hoje, imp) > 20;
            return `
            <button type="button" class="w-full flex items-center gap-3 text-left" data-acao="geral-banco" data-valor="${esc(g.chave)}">
              ${htmlSeloBanco(g.nome, g.banco, 'hc-selo-sm')}
              <span class="min-w-0 flex-1">
                <span class="flex items-center justify-between gap-2 text-[12.5px]">
                  <span class="text-white truncate">${esc(g.nome)}${velho ? ' <span class="text-amber-300 text-[10.5px]">· extrato antigo</span>' : ''}</span>
                  <span class="hc-money font-semibold shrink-0 ${g.saldo < 0 ? 'text-rose-300' : 'text-white'}">${g.saldo < 0 ? '−' : ''}${brl(Math.abs(g.saldo))}</span>
                </span>
                <span class="flex items-center gap-2 mt-1">
                  <span class="hc-progress flex-1"><span style="width:${Math.max(2, (Math.abs(g.saldo) / maxSaldo) * 100).toFixed(1)}%;background:${corCartao({ nome: g.nome, id: g.chave })[0]}"></span></span>
                  <span class="text-[10.5px] text-white/45 shrink-0">+${curtoBrl(g.ent)} / −${curtoBrl(g.sai)}</span>
                </span>
              </span>
            </button>`;
          }).join('')}
        </div>`;
    const blocoContas = `
      <section class="hc-panel p-5 sm:p-6 min-w-0 h-full">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-white">Bancos</h2>
            <p class="text-[11px] text-white/50">${plural(grupos.length, 'banco', 'bancos')} · ${plural(contas.length, 'conta', 'contas')} · entradas e saídas de ${esc(util.nomeMes(mes).split(' ')[0].toLowerCase())}</p>
          </div>
          <button type="button" class="hc-btn hc-btn-sm" data-acao="aba" data-valor="cadastros">Contas</button>
        </div>
        ${contas.length ? `
        <div class="mt-4 flex flex-col md:flex-row md:items-center gap-6">
          ${htmlPalcoBanco(grupos, gSel, fachada, 'data-acao', 'geral-banco')}
          <div class="min-w-0 flex-1">${detalhe}</div>
        </div>` : '<p class="text-xs text-white/50 py-4">Nenhuma conta cadastrada.</p>'}
      </section>`;

    /* ---- Cartões (a mesma carteira) ---- */
    if (estado.cartao !== 'todos' && !cartoes.some((c) => c.id === estado.cartao)) estado.cartao = 'todos';
    const proximoMes = util.addMeses(mes, 1);
    const parcProx = parcelasDosCartoes(cartoes).filter((p) => p.ultimoMes >= proximoMes).reduce((s, p) => s + p.valor, 0);
    const semVenc = cartoes.filter((c) => !c.vencDia);
    const ladoCartoes = htmlLadoCartoes(cartoes, estado.cartao, mes);

    const blocoCartoes = `
      <section class="hc-panel p-5 sm:p-6 min-w-0 h-full">
        <div class="flex items-start justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-white">Cartões</h2>
            <p class="text-[11px] text-white/50">${plural(cartoes.length, 'cartão', 'cartões')}${parcProx ? ` · <span class="hc-money">${brl(parcProx)}</span> em parcelas em ${esc(util.nomeMes(proximoMes).split(' ')[0].toLowerCase())}` : ''}</p>
          </div>
          <button type="button" class="hc-btn hc-btn-sm" data-acao="aba" data-valor="cartoes">Ver faturas</button>
        </div>
        ${cartoes.length ? `
        <div class="mt-4 flex flex-col md:flex-row md:items-start gap-6">
          <div class="shrink-0 md:w-[330px]">
            ${htmlCarteira({
              cartoes, sel: estado.cartao, aberta: Boolean(estado.carteiraAberta), mes, attr: 'data-acao',
              fatura: (ids) => Math.max(0, faturaDoMes(ids, mes)),
              parte: ctx.perfil !== 'casal' && cartoes.some((c) => c.dono === 'casal') ? (ids) => Math.max(0, parteDaFatura(ids, mes)) : null,
            })}
            <div class="mt-3 flex flex-wrap gap-1.5 justify-center">
              ${cartoes.map((c) => `<span class="hc-chip">${esc(c.nome)} · ${c.vencDia ? `vence dia ${c.vencDia}` : '<button type="button" class="underline" data-acao="geral-venc" data-id="' + esc(c.id) + '">informar vencimento</button>'}</span>`).join('')}
            </div>
            ${semVenc.length ? '<p class="text-[11px] text-white/45 text-center mt-2">Com o dia do vencimento, a fatura aparece no calendário e na previsão.</p>' : ''}
          </div>
          ${ladoCartoes}
        </div>` : '<p class="text-xs text-white/50 py-4">Nenhum cartão cadastrado.</p>'}
      </section>`;

    /* ---- Próximos dias (7 ou 14) ---- */
    const nDias = estado.diasGeral || 14;
    const ate = util.addDias(hoje, nDias - 1);
    const eventos = eventosAte(ate);
    const dias = Array.from({ length: nDias }, (_, i) => util.addDias(hoje, i));
    const sel = estado.diaGeral && dias.includes(estado.diaGeral) ? estado.diaGeral : null;
    const lista = sel ? eventos.filter((e) => e.data === sel) : eventos;
    const semanas = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    const blocoCalendario = `
      <section class="hc-panel p-5 sm:p-6 min-w-0 h-full">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-white">Próximos ${nDias} dias</h2>
            <p class="text-[11px] text-white/50">Contas a pagar, faturas, créditos e contas fixas previstas</p>
          </div>
          <div class="hc-ini-periodos">
            ${[7, 14].map((n) => `<button type="button" class="${n === nDias ? 'is-on' : ''}" data-acao="geral-dias" data-valor="${n}">${n} dias</button>`).join('')}
          </div>
        </div>
        <div class="hc-geral-cal mt-4">
          ${dias.map((d) => {
            const doDia = eventos.filter((e) => e.data === d && !e.pago);
            const sai = doDia.filter((e) => e.tipo === 'saida').reduce((s, e) => s + e.valor, 0);
            const entra = doDia.filter((e) => e.tipo === 'entrada').reduce((s, e) => s + e.valor, 0);
            const dt = util.dataDe(d);
            return `
              <button type="button" class="hc-geral-dia${d === hoje ? ' is-hoje' : ''}${d === sel ? ' is-sel' : ''}${doDia.length ? ' tem' : ''}" data-acao="geral-dia" data-valor="${d}" aria-label="${esc(util.fmtData(d))}${doDia.length ? `: ${doDia.length} itens` : ''}">
                <span class="text-[10px] uppercase tracking-wide text-white/45">${semanas[dt.getDay()]}</span>
                <span class="text-[15px] font-bold text-white leading-tight">${dt.getDate()}</span>
                <span class="hc-geral-pontos">${sai ? '<i class="is-sai"></i>' : ''}${entra ? '<i class="is-entra"></i>' : ''}</span>
                ${sai ? `<span class="hc-money text-[9.5px] text-rose-200/90 leading-none">${esc(curtoBrl(sai))}</span>` : ''}
              </button>`;
          }).join('')}
        </div>
        <div class="mt-4">
          <div class="flex items-center justify-between gap-2 mb-1">
            <h3 class="text-[12.5px] font-semibold text-white/80">${sel ? esc(util.fmtData(sel)) : 'Tudo no período'}</h3>
            ${sel ? '<button type="button" class="text-[11px] text-white/55 hover:text-white" data-acao="geral-dia" data-valor="">Ver todos</button>' : ''}
          </div>
          <div class="space-y-1">
            ${lista.length ? lista.map((e) => `
              <button type="button" class="hc-geral-linha${e.previsto ? ' is-previsto' : ''}${e.pago ? ' opacity-50' : ''}" data-acao="${e.cartaoId ? 'aba' : 'aba'}" data-valor="${e.cartaoId ? 'cartoes' : 'lancamentos'}">
                <span class="hc-row-ico ${e.tipo === 'entrada' ? 'text-emerald-300' : ''}">${ui.icone(e.icone)}</span>
                <span class="min-w-0 flex-1 text-left">
                  <span class="block text-[13px] font-medium text-white truncate">${esc(e.titulo)}</span>
                  <span class="block text-[11px] text-white/45 truncate">${esc(util.fmtData(e.data).slice(0, 5))} · ${esc(e.sub)}</span>
                </span>
                <span class="hc-money text-[13px] font-semibold shrink-0 ${e.tipo === 'entrada' ? 'text-emerald-300' : 'text-white'}">${e.previsto ? '~' : ''}${e.tipo === 'entrada' ? '+' : '−'}${brl(e.valor)}</span>
              </button>`).join('') : `<p class="text-xs text-white/50 py-3">${sel ? 'Nada neste dia.' : 'Nada para pagar ou receber nesses dias.'}</p>`}
          </div>
        </div>
      </section>`;

    /* ---- Top 5 categorias do mês ---- */
    const anterior = util.addMeses(mes, -1);
    const porCat = (m) => store.transacoesVisiveis(ctx.perfil).filter((t) => t.tipo === 'despesa' && t.data.startsWith(m) && t.data <= util.hoje())
      .reduce((o, t) => { const v = vp(t); if (v) o[t.categoria] = (o[t.categoria] || 0) + v; return o; }, {});
    const agora = porCat(mes);
    const antes = porCat(anterior);
    const totalMes = Object.values(agora).reduce((s, v) => s + v, 0);
    const top = Object.entries(agora).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const maxCat = top.length ? top[0][1] : 1;
    const blocoTop = `
      <section class="hc-panel p-5 sm:p-6 min-w-0 h-full">
        <h2 class="text-sm font-semibold text-white">Onde mais gastamos</h2>
        <p class="text-[11px] text-white/50">Top 5 categorias de ${esc(util.nomeMes(mes).split(' ')[0].toLowerCase())} · comparado a ${esc(util.nomeMes(anterior).split(' ')[0].toLowerCase())}</p>
        <div class="mt-4 space-y-3">
          ${top.length ? top.map(([cat, v]) => {
            const a = antes[cat] || 0;
            const dif = a ? Math.round(((v - a) / a) * 100) : null;
            return `
              <button type="button" class="block w-full text-left" data-acao="geral-cat" data-valor="${esc(cat)}">
                <span class="flex items-center justify-between gap-2 text-[12.5px]">
                  <span class="text-white truncate">${esc(store.nomeCategoria(cat))}</span>
                  <span class="shrink-0 flex items-center gap-2">
                    ${dif !== null && dif !== 0 ? `<span class="text-[10.5px] font-semibold ${dif > 0 ? 'text-rose-300' : 'text-emerald-300'}">${dif > 0 ? '↑' : '↓'}${Math.abs(dif)}%</span>` : ''}
                    <span class="hc-money font-semibold text-white">${brl(v)}</span>
                  </span>
                </span>
                <span class="flex items-center gap-2 mt-1.5">
                  <span class="hc-progress flex-1"><span style="width:${((v / maxCat) * 100).toFixed(1)}%"></span></span>
                  <span class="text-[10.5px] text-white/45 w-8 text-right">${totalMes ? Math.round((v / totalMes) * 100) : 0}%</span>
                </span>
              </button>`;
          }).join('') : '<p class="text-xs text-white/50 py-3">Nenhum gasto neste mês ainda.</p>'}
        </div>
      </section>`;

    return `
      <div class="space-y-4">
        ${htmlAvisoCaixinhas()}
        ${blocoResultado}
        ${blocoCartoes}
        ${blocoContas}
        <div class="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div class="xl:col-span-2 min-w-0">${blocoCalendario}</div>
          <div class="min-w-0">${blocoTop}</div>
        </div>
      </div>`;
  }

  /** R$ 1,2 mil · R$ 350 (cabe na célula do calendário). */
  function curtoBrl(c) {
    const v = c / 100;
    if (v >= 1000) return `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
    return `${Math.round(v)}`;
  }

  function htmlAbaLancamentos() {
    return `
      ${htmlAvisoCaixinhas()}
      ${htmlKpis()}
      <section class="hc-panel p-4 sm:p-5">
        <form id="fin-rapido" class="flex flex-col sm:flex-row gap-2.5" autocomplete="off">
          <label class="sr-only" for="fin-rapido-txt">Lançamento rápido</label>
          <div class="relative flex-1">
            <span class="absolute left-3.5 top-1/2 -translate-y-1/2 hc-accent-text pointer-events-none">${ui.icone('raio')}</span>
            <input id="fin-rapido-txt" class="hc-field !pl-10 !py-3 !text-[15px]" placeholder='Ex.: "mercado 230,50 ontem cartão"  ·  "+ salário 6.500 dia 5"' autocomplete="off" spellcheck="false">
          </div>
          <div class="flex gap-2">
            <button type="submit" class="hc-btn hc-btn-accent !py-3 !px-5 flex-1 sm:flex-none">Lançar</button>
            <button type="button" class="hc-btn !py-3 flex-1 sm:flex-none" data-acao="nova-transacao">Detalhado</button>
          </div>
        </form>
        <div id="fin-rapido-preview" class="mt-3 min-h-[26px] flex flex-wrap items-center gap-1.5 text-[11px]">${htmlPreview(null)}</div>
      </section>
      <section class="hc-panel p-4 sm:p-5">
        ${htmlFiltros()}
        <div id="fin-lista" class="mt-2">${htmlLista()}</div>
      </section>`;
  }

  function filtrosAtivos() {
    const f = estado.filtro;
    return Boolean(f.categoria || f.conta || f.entidade || f.status || f.busca || (ctx.perfil !== 'casal' && f.escopo !== 'todos'));
  }

  function htmlFiltros() {
    const f = estado.filtro;
    const perfil = ctx.perfil;
    const contas = store.contasLancaveis(perfil);
    const ents = store.entidadesLancaveis(perfil);
    return `
      <div class="flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-white">Livro-razão</h2>
          ${perfil !== 'casal' ? `
            <div class="hc-seg" role="group" aria-label="Escopo dos lançamentos">
              ${[['todos', 'Tudo que vejo'], ['meus', 'Só meus'], ['casal', 'Do casal']].map(([v, n]) => `<button type="button" aria-pressed="${f.escopo === v}" data-acao="filtro-escopo" data-valor="${v}">${n}</button>`).join('')}
            </div>` : ''}
        </div>
        <div class="grid grid-cols-2 lg:grid-cols-5 gap-2">
          <label class="relative col-span-2 lg:col-span-1">
            <span class="sr-only">Buscar</span>
            <span class="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 pointer-events-none">${ui.icone('busca', 'w-3.5 h-3.5')}</span>
            <input type="search" name="f-busca" class="hc-field !pl-9" placeholder="Buscar (todos os meses)" value="${esc(f.busca)}" autocomplete="off">
          </label>
          <select name="f-categoria" class="hc-field" aria-label="Filtrar por categoria">
            <option value="">Todas as categorias</option>
            <optgroup label="Saídas">${opcoesCategoria('despesa', f.categoria)}</optgroup>
            <optgroup label="Entradas">${opcoesCategoria('receita', f.categoria)}</optgroup>
            ${opcao('__transf', 'Transferências', f.categoria)}
          </select>
          <select name="f-conta" class="hc-field" aria-label="Filtrar por conta">
            <option value="">Todas as contas</option>
            ${contas.map((c) => opcao(c.id, c.nome, f.conta)).join('')}
          </select>
          <select name="f-entidade" class="hc-field" aria-label="Filtrar por entidade">
            <option value="">Todas as entidades</option>
            ${ents.map((e) => opcao(e.id, e.nome, f.entidade)).join('')}
            ${opcao('__sem', 'Sem vínculo', f.entidade)}
          </select>
          <select name="f-status" class="hc-field" aria-label="Filtrar por status">
            <option value="">Todos os status</option>
            ${opcao('pendente', 'Pendentes', f.status)}
            ${opcao('conciliado', 'Conciliados', f.status)}
          </select>
        </div>
        ${filtrosAtivos() ? `<div><button type="button" class="hc-btn hc-btn-sm" data-acao="limpar-filtros">${ui.icone('x', 'w-3 h-3')} Limpar filtros</button></div>` : ''}
      </div>`;
  }

  function transacoesFiltradas() {
    const f = estado.filtro;
    const perfil = ctx.perfil;
    const busca = util.norm(f.busca);
    return store.transacoesVisiveis(perfil).filter((t) => {
      if (!busca && util.mesDe(t.data) !== estado.mes) return false;
      if (perfil !== 'casal') {
        if (f.escopo === 'meus' && t.escopo !== perfil) return false;
        if (f.escopo === 'casal' && t.escopo !== 'casal') return false;
      }
      if (f.categoria === '__transf') { if (t.tipo !== 'transferencia') return false; }
      else if (f.categoria && t.categoria !== f.categoria) return false;
      if (f.conta && t.contaId !== f.conta && t.contaDestinoId !== f.conta) return false;
      if (f.entidade === '__sem') { if (t.entidadeId || t.tipo === 'transferencia') return false; }
      else if (f.entidade && t.entidadeId !== f.entidade) return false;
      if (f.status && t.status !== f.status) return false;
      if (busca) {
        const conta = store.conta(t.contaId);
        const alvo = util.norm(`${t.descricao} ${t.obs || ''} ${store.nomeCategoria(t.categoria)} ${conta ? conta.nome : ''}`);
        if (!alvo.includes(busca)) return false;
      }
      return true;
    }).sort((a, b) => b.data.localeCompare(a.data) || String(b.criadoEm).localeCompare(String(a.criadoEm)));
  }

  function htmlLista() {
    const lista = transacoesFiltradas();
    const buscando = Boolean(estado.filtro.busca.trim());
    if (!lista.length) {
      const msg = buscando
        ? 'Nada encontrado para essa busca.'
        : `Nenhum lançamento em ${util.nomeMes(estado.mes).toLowerCase()}${filtrosAtivos() ? ' com esses filtros' : ''}.`;
      return `
        <div class="py-10 text-center">
          <p class="text-sm text-white/70">${esc(msg)}</p>
          ${filtrosAtivos()
            ? '<button type="button" class="hc-btn hc-btn-sm mt-3" data-acao="limpar-filtros">Limpar filtros</button>'
            : '<p class="text-xs text-white/45 mt-1.5">Use o lançamento rápido acima ou importe um extrato na aba Conciliação.</p>'}
        </div>`;
    }
    const grupos = new Map();
    lista.forEach((t) => {
      if (!grupos.has(t.data)) grupos.set(t.data, []);
      grupos.get(t.data).push(t);
    });
    let html = buscando ? `<p class="text-[11px] text-white/45 px-1.5 pt-2">${plural(lista.length, 'resultado', 'resultados')} em todos os meses</p>` : '';
    grupos.forEach((ts, data) => {
      const saidas = ts.filter((t) => t.tipo === 'despesa').reduce((s, t) => s + t.valor, 0);
      html += `
        <div class="hc-day-head">
          <span>${esc(util.rotuloDia(data, buscando))}</span>
          ${saidas ? `<span class="hc-money">−${brl(saidas)}</span>` : ''}
        </div>
        ${ts.map(htmlLinha).join('')}`;
    });
    return html;
  }

  function htmlLinha(t) {
    const conta = store.conta(t.contaId);
    const destino = t.contaDestinoId ? store.conta(t.contaDestinoId) : null;
    const ent = t.entidadeId ? store.entidade(t.entidadeId) : null;
    const icone = t.tipo === 'receita' ? 'entrada' : t.tipo === 'transferencia' ? 'transf' : 'saida';
    const nomeConta = (c, id, ehDestino) => (c ? c.nome : id ? nomeContaPrivada(t, ehDestino) : '?');
    const meta = t.tipo === 'transferencia'
      ? `${nomeConta(conta, t.contaId)} → ${nomeConta(destino, t.contaDestinoId, true)}`
      : [store.nomeCategoria(t.categoria), t.contaId ? nomeConta(conta, t.contaId) : ''].filter(Boolean).join(' · ');
    const pendente = t.status === 'pendente';
    const rotuloStatus = pendente ? 'Pendente' : 'Conciliado';
    const qtdDocs = store.documentosDaTransacao(t.id).filter((d) => store.podeVer(d.escopo, ctx.perfil)).length;
    const compra = t.dataCompra ? ` · ${t.tipo === 'receita' ? 'crédito' : 'compra'} ${util.fmtData(t.dataCompra)}` : '';
    const clipe = qtdDocs ? ` · <span class="hc-accent-text" title="${plural(qtdDocs, 'comprovante no Cofre', 'comprovantes no Cofre')}">${ui.icone('clipe', 'w-3 h-3 inline -mt-0.5')}${qtdDocs > 1 ? qtdDocs : ''}</span>` : '';
    return `
      <div class="hc-row${estado.destaque === t.id ? ' is-novo' : ''}">
        <button type="button" class="hc-row-main" data-acao="editar" data-id="${esc(t.id)}">
          <span class="hc-row-ico is-${t.tipo}">${ui.icone(icone)}</span>
          <span class="min-w-0 flex-1">
            <span class="block text-[13.5px] font-medium text-white truncate">${esc(t.descricao || store.nomeCategoria(t.categoria))}</span>
            <span class="block text-[11px] text-white/50 truncate">${esc(meta)}${ent ? ` · <span class="text-white/65">${esc(ent.nome)}</span>` : ''}${compra}${clipe}</span>
          </span>
          <span class="hidden md:inline-flex shrink-0">${htmlEscopo(t.escopo)}</span>
          <span class="text-[13.5px] text-right shrink-0 pl-1">${htmlValor(t)}</span>
        </button>
        <button type="button" class="hc-status ${pendente ? 'is-pendente' : 'is-conciliado'}" data-acao="alternar-status" data-id="${esc(t.id)}"
          title="${rotuloStatus} — clique para marcar como ${pendente ? 'conciliado' : 'pendente'}" aria-label="${rotuloStatus}. Alternar status de ${esc(t.descricao)}">
          ${ui.icone(pendente ? 'relogio' : 'check', 'w-3 h-3')}<span class="hidden sm:inline">${rotuloStatus}</span>
        </button>
      </div>`;
  }

  /* ---------- Aba: Por categoria ---------- */
  function agrupar(lista, chaveDe, nomeDe) {
    const mapa = new Map();
    lista.forEach((t) => {
      const k = chaveDe(t);
      const g = mapa.get(k) || { chave: k, nome: nomeDe(k), total: 0, qtd: 0, anterior: 0 };
      const v = vp(t);
      if (!v) return;
      g.total += v;
      g.qtd += 1;
      mapa.set(k, g);
    });
    return [...mapa.values()].sort((a, b) => b.total - a.total);
  }

  function htmlAbaCategorias() {
    const perfil = ctx.perfil;
    const visiveis = store.transacoesVisiveis(perfil);
    const doMes = (mes, tipo) => visiveis.filter((t) => t.tipo === tipo && util.mesDe(t.data) === mes);
    const mesAnterior = util.addMeses(estado.mes, -1);
    const desp = doMes(estado.mes, 'despesa');
    const despAnt = doMes(mesAnterior, 'despesa');

    const chaveCat = (t) => t.categoria || 'outros';
    const chaveEnt = (t) => t.entidadeId || '__sem';
    const nomeEnt = (k) => (k === '__sem' ? 'Sem vínculo' : ((store.entidade(k) || {}).nome || 'Entidade removida'));

    const cats = agrupar(desp, chaveCat, (k) => store.nomeCategoria(k));
    const catsAnt = new Map(agrupar(despAnt, chaveCat, (k) => k).map((g) => [g.chave, g.total]));
    cats.forEach((g) => { g.anterior = catsAnt.get(g.chave) || 0; });

    const ents = agrupar(desp, chaveEnt, nomeEnt);
    const entsAnt = new Map(agrupar(despAnt, chaveEnt, (k) => k).map((g) => [g.chave, g.total]));
    ents.forEach((g) => { g.anterior = entsAnt.get(g.chave) || 0; });

    const recs = agrupar(doMes(estado.mes, 'receita'), (t) => t.categoria || 'outras_receitas', (k) => store.nomeCategoria(k));
    const nomeMes = util.nomeMes(estado.mes).toLowerCase();

    return `
      ${htmlKpis()}
      <div class="grid grid-cols-1 xl:grid-cols-5 gap-4">
        <section class="hc-panel p-5 sm:p-6 xl:col-span-3">
          ${htmlBarras({ titulo: 'Gastos por categoria', sub: `Saídas de ${nomeMes}. Clique numa barra para ver os lançamentos.`, itens: cats, filtro: 'categoria', vazio: 'Nenhuma saída neste mês.' })}
        </section>
        <div class="xl:col-span-2 space-y-4">
          <section class="hc-panel p-5 sm:p-6">
            ${htmlBarras({ titulo: 'Por entidade vinculada', sub: 'Quanto cada ativo (casa, carro, pet, projeto) consumiu.', itens: ents, filtro: 'entidade', vazio: 'Nenhuma saída neste mês.' })}
          </section>
          <section class="hc-panel p-5 sm:p-6">
            ${htmlBarras({ titulo: 'Entradas por categoria', sub: `Receitas de ${nomeMes}.`, itens: recs, filtro: 'categoria', vazio: 'Nenhuma entrada neste mês.', semComparacao: true })}
          </section>
        </div>
      </div>`;
  }

  /** Barras horizontais de uma série (uma cor só, ordenadas); valores sempre visíveis em texto. */
  function htmlBarras({ titulo, sub, itens, filtro, vazio, semComparacao }) {
    const total = itens.reduce((s, it) => s + it.total, 0);
    const maximo = itens.reduce((m, it) => Math.max(m, it.total), 0);
    const cabecalho = `
      <div class="flex items-start justify-between gap-3 mb-3">
        <div class="min-w-0">
          <h3 class="text-sm font-semibold text-white">${esc(titulo)}</h3>
          <p class="text-[11px] text-white/50 mt-0.5">${esc(sub)}</p>
        </div>
        ${total ? `<span class="hc-money text-sm font-semibold text-white shrink-0">${brl(total)}</span>` : ''}
      </div>`;
    if (!itens.length) return `${cabecalho}<p class="text-xs text-white/45 py-6 text-center">${esc(vazio)}</p>`;
    return `
      ${cabecalho}
      <div class="relative" data-grafico>
        ${itens.map((it) => {
          const pct = total ? (it.total / total) * 100 : 0;
          const largura = maximo ? Math.max(1.5, (it.total / maximo) * 100) : 0;
          let comparacao = '';
          if (!semComparacao) {
            if (!it.anterior) comparacao = 'Sem gastos no mês anterior';
            else {
              const delta = Math.round(((it.total - it.anterior) / it.anterior) * 100);
              comparacao = `${delta > 0 ? '+' : ''}${delta}% vs. mês anterior (${brl(it.anterior)})`;
            }
          }
          const rotuloAcessivel = `${it.nome}: ${brl(it.total)}, ${pct.toFixed(0)}% do total, ${plural(it.qtd, 'lançamento', 'lançamentos')}`;
          return `
            <button type="button" class="hc-barra-linha" data-acao="filtrar-por" data-tipo="${filtro}" data-valor="${esc(it.chave)}"
              data-tip-nome="${esc(it.nome)}" data-tip-valor="${esc(brl(it.total))}" data-tip-info="${esc(`${pct.toFixed(1).replace('.', ',')}% do total · ${plural(it.qtd, 'lançamento', 'lançamentos')}`)}" data-tip-comp="${esc(comparacao)}"
              aria-label="${esc(rotuloAcessivel)}">
              <span class="hc-barra-rotulo">${esc(it.nome)}</span>
              <span class="hc-barra-trilho"><span class="hc-barra" style="width:${largura.toFixed(1)}%"></span></span>
              <span class="hc-barra-valor hc-money">${brl(it.total)}</span>
              <span class="hc-barra-pct">${pct.toFixed(0)}%</span>
            </button>`;
        }).join('')}
        <div class="hc-tip" role="tooltip" hidden></div>
      </div>`;
  }

  function htmlTooltip(linha) {
    const d = linha.dataset;
    return `<strong>${esc(d.tipNome)}</strong><span class="hc-money block text-white font-semibold">${esc(d.tipValor)}</span><span class="block">${esc(d.tipInfo)}</span>${d.tipComp ? `<span class="block text-white/55">${esc(d.tipComp)}</span>` : ''}`;
  }

  /* ---------- Aba: Conciliação ---------- */
  /* ------------------------------------------------------------------------
     CARTÕES: carteira com os cartões e as compras parceladas
     ------------------------------------------------------------------------ */
  // "AMAZON 03/08", "LOJA X PARC 3/10", "PARCELA 02 DE 06"
  const RE_PARCELA = /(?:\bparc(?:ela)?\.?\s*)?\(?\s*\b(\d{1,2})\s*(?:\/|\bde\b)\s*(\d{1,2})\b\s*\)?\s*$|\bparc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|\bde\b)\s*(\d{1,2})\b/i;
  function lerParcela(descricao, dataRef) {
    const d = String(descricao || '').trim();
    const m = RE_PARCELA.exec(d);
    if (!m) return null;
    const n = Number(m[1] || m[3]);
    const total = Number(m[2] || m[4]);
    if (!(n >= 1 && total >= 2 && total <= 48 && n <= total)) return null;
    // Sem "PARC": "05/11" pode ser a data (dia/mês) da compra — se for uma data logo antes do lançamento, não é parcela
    if (!/parc/i.test(m[0]) && util.validaISO(dataRef) && total <= 12) {
      const ano = Number(dataRef.slice(0, 4));
      const datas = [ano, ano - 1].map((a) => `${a}-${String(total).padStart(2, '0')}-${String(n).padStart(2, '0')}`).filter((x) => util.validaISO(x));
      if (datas.some((x) => { const dif = util.diffDias(dataRef, x); return dif >= 0 && dif <= 7; })) return null;
    }
    // Tira a parcela (e repetições dela, como "(03/07) 03/07") e parênteses vazios
    const base = (d.slice(0, m.index) + ' ' + d.slice(m.index + m[0].length))
      .replace(/\(?\s*\b\d{1,2}\s*\/\s*\d{1,2}\b\s*\)?/g, (x) => (/^\(?\s*\d{1,2}\s*\/\s*\d{1,2}\s*\)?$/.test(x.trim()) ? ' ' : x))
      .replace(/\(\s*\)/g, ' ').replace(/[\s\-–·*]+$/, '').replace(/\s+/g, ' ').trim();
    return { n, total, base: base || d };
  }

  const mesesEntre = (de, ate) => {
    const [a1, m1] = de.split('-').map(Number);
    const [a2, m2] = ate.split('-').map(Number);
    return (a2 - a1) * 12 + (m2 - m1);
  };

  /** Compras parceladas dos cartões (a parcela mais recente de cada compra, avançada até o mês atual). */
  function parcelasDosCartoes(cartoes) {
    const ids = new Set(cartoes.map((c) => c.id));
    const mesAtual = util.mesAtual();
    const grupos = new Map();
    store.transacoesVisiveis(ctx.perfil).forEach((t) => {
      if (t.tipo !== 'despesa' || !ids.has(t.contaId)) return;
      const p = lerParcela(t.descricao, t.dataCompra || t.data);
      if (!p) return;
      const k = `${t.contaId}|${util.chaveDescricao(p.base)}|${t.valor}|${p.total}`;
      const atual = grupos.get(k);
      if (!atual || p.n > atual.n) grupos.set(k, Object.assign({ t }, p));
    });
    return [...grupos.values()].map((g) => {
      const mesParcela = util.mesDe(g.t.data);
      const passou = Math.max(0, mesesEntre(mesParcela, mesAtual));
      const n = Math.min(g.total, g.n + passou); // fatura não importada ainda: a parcela segue andando
      return {
        t: g.t, conta: store.conta(g.t.contaId), nome: g.base, valor: g.t.valor, n, total: g.total,
        pago: n * g.t.valor, falta: (g.total - n) * g.t.valor,
        ultimoMes: util.addMeses(mesParcela, g.total - g.n),
      };
    }).filter((p) => p.n < p.total || p.ultimoMes >= mesAtual)
      .sort((a, b) => b.falta - a.falta || a.nome.localeCompare(b.nome));
  }

  const CORES_BANCO = [
    [/santander/, '#ec0000', '#7a0000'], [/nubank|\bnu\b|roxinho/, '#8a05be', '#3d0066'], [/ita[uú]/, '#ec7000', '#123a8c'],
    [/inter\b|banco inter/, '#ff7a00', '#c74400'], [/bradesco/, '#cc092f', '#5c0016'], [/c6/, '#3a3a3a', '#0b0b0b'],
    [/caixa/, '#005ca9', '#003366'], [/\bbb\b|banco do brasil|ourocard/, '#1d4fa8', '#e8c400'], [/picpay/, '#21c25e', '#0d7a3a'],
    [/mercado ?pago/, '#00b1ea', '#005f9e'], [/neon/, '#00c2ff', '#0055ff'], [/will/, '#ffd400', '#b38f00'],
    [/xp\b/, '#2b2b2b', '#000'], [/sicoob|sicredi/, '#00a091', '#005a52'], [/next/, '#00e676', '#00813f'],
  ];
  const PALETA_CARTAO = [['#3b82f6', '#1e3a8a'], ['#14b8a6', '#0f4c47'], ['#a855f7', '#4c1d95'], ['#f43f5e', '#7f1d3a'], ['#f59e0b', '#7c4a03']];
  function corCartao(c) {
    const n = util.norm(c.nome);
    const banco = CORES_BANCO.find(([re]) => re.test(n));
    if (banco) return [banco[1], banco[2]];
    let h = 0;
    for (const ch of c.id) h = (h * 31 + ch.charCodeAt(0)) % 997;
    return PALETA_CARTAO[h % PALETA_CARTAO.length];
  }

  /**
   * Carteira de couro (Financeiro → Cartões e Início): cartões em escada no bolso; tocar abre em leque.
   * opts: { cartoes, sel ('todos' | id), aberta, mes, fatura(ids) → centavos, attr ('data-acao' | 'data-ini'), rodape(dica) → html, nomePerfil(k) }
   */
  function htmlCarteira(o) {
    const nomeMesCurto = (m) => util.nomeMes(m).split(' ')[0].toLowerCase();
    const A = o.attr || 'data-acao';
    const itens = o.cartoes.map((c) => { const [c1, c2] = corCartao(c); return { id: c.id, nome: c.nome, banco: bancoDe(c.nome), dono: o.nomePerfil ? o.nomePerfil(c.dono) : nomePerfil(c.dono), c1, c2 }; });
    // o escolhido fica na frente da pilha
    const ordem = itens.filter((x) => x.id !== o.sel).concat(itens.filter((x) => x.id === o.sel));
    const n = ordem.length;
    const passo = n > 1 ? Math.min(24, 66 / (n - 1)) : 0;
    // leque mais fechado: os cartões abertos cabem na largura da carteira (não saem do bloco)
    const passoAng = n > 1 ? Math.min(4.5, 9 / (n - 1)) : 0;
    const cartaoHtml = (x, i) => {
      const f = n > 1 ? i / (n - 1) : 0.5;
      const ang = (i - (n - 1) / 2) * passoAng;
      const topo = i * passo + 4;
      const topoFinal = n > 1 ? -108 + 58 * Math.pow(f, 1.1) : -60; // escada: todos aparecem acima do bolso
      const vars = `--top:${topo.toFixed(1)}px;--z:${i + 1};--fx:${(ang * 1.93).toFixed(1)}px;--fy:${(topoFinal - topo).toFixed(1)}px;--fr:${ang.toFixed(2)}deg;--c1:${x.c1};--c2:${x.c2}`;
      return `
      <button type="button" class="hc-cw-cartao${x.id === o.sel ? ' is-sel' : ''}" style="${vars}" ${A}="cartao" data-valor="${esc(x.id)}" aria-pressed="${x.id === o.sel}" tabindex="${o.aberta ? 0 : -1}">
        <span class="hc-cw-topo"><span class="flex items-center gap-2 min-w-0">${htmlSeloBanco(x.nome, x.banco, 'hc-selo-cartao')}<span class="hc-cw-logo">${esc(x.nome)}</span></span><span class="hc-cw-dica">${esc(x.dono)}</span></span>
        <span class="hc-cw-meta"><span>Fatura ${esc(nomeMesCurto(o.mes))}</span><span class="hc-money">${brl(o.fatura([x.id]))}</span></span>
      </button>`;
    };
    const escolhido = o.cartoes.find((c) => c.id === o.sel);
    const idsBolso = escolhido ? [escolhido.id] : o.cartoes.map((c) => c.id);
    const totalBolso = o.fatura(idsBolso);
    // No pessoal com cartão do casal: em destaque a sua parte; o total da fatura fica pequeno embaixo
    const parteBolso = o.parte ? o.parte(idsBolso) : null;
    const [vInt, vCent] = valorPartes(parteBolso !== null ? parteBolso : totalBolso);
    const dica = dicaDaCarteira(o.aberta, o.sel);
    return `
        <div class="hc-cw-palco${o.aberta ? ' is-aberta' : ''}" data-carteira>
          <div class="hc-cw${o.aberta ? ' is-aberta' : ''}" ${A}="carteira">
            <div class="hc-cw-casco">
              <div class="hc-cw-grao"></div>
              <div class="hc-cw-costura"></div>
              <div class="hc-cw-titulo">Carteira</div>
              <div class="hc-cw-clip"><div class="hc-cw-fenda">${ordem.map(cartaoHtml).join('')}</div></div>
              <div class="hc-cw-sombra"></div>
              <button type="button" class="hc-cw-bolso" ${A}="carteira" aria-expanded="${o.aberta}" aria-label="Abrir ou fechar a carteira">
                <span class="hc-cw-grao"></span>
                <span class="hc-cw-bolso-costura"></span>
                <span class="hc-cw-saldo">
                  <span class="hc-cw-rotulo block">${esc(escolhido ? escolhido.nome : `Todos os cartões · ${plural(o.cartoes.length, 'cartão', 'cartões')}`)}</span>
                  <span class="hc-cw-valor block hc-money">${esc(vInt)}<small>${esc(vCent)}</small></span>
                  <span class="hc-cw-sub block">${parteBolso !== null
                    ? `Sua parte · fatura total de ${esc(nomeMesCurto(o.mes))} <b class="hc-money text-white/80">${brl(totalBolso)}</b>`
                    : `Fatura de ${esc(nomeMesCurto(o.mes))}`}</span>
                </span>
              </button>
            </div>
          </div>
          <div class="hc-cw-rodape">${o.rodape ? o.rodape(dica) : `<span class="hc-cw-ponto"></span><span data-carteira-dica>${dica}</span>`}</div>
        </div>`;
  }
  const dicaDaCarteira = (aberta, sel) => (aberta
    ? (sel === 'todos' || !sel ? 'Escolha um cartão ou toque no bolso para fechar' : 'Toque no mesmo cartão para ver todos')
    : 'Toque na carteira para abrir os cartões em leque');

  /** Abre/fecha a carteira já desenhada (sem redesenhar, para a animação aparecer). */
  function alternarCarteira(w, aberta, sel) {
    if (!w) return;
    w.classList.toggle('is-aberta', aberta);
    w.querySelector('.hc-cw').classList.toggle('is-aberta', aberta);
    w.querySelector('.hc-cw-bolso').setAttribute('aria-expanded', String(aberta));
    w.querySelectorAll('.hc-cw-cartao').forEach((b) => { b.tabIndex = aberta ? 0 : -1; });
    const dica = w.querySelector('[data-carteira-dica]');
    if (dica) dica.textContent = dicaDaCarteira(aberta, sel);
  }

  /** Ao lado da carteira: para onde vai a fatura (categorias) e as maiores compras do cartão escolhido ou de todos. */
  function htmlLadoCartoes(cartoes, sel, mes) {
    const cartoesSel = sel && sel !== 'todos' ? cartoes.filter((c) => c.id === sel) : cartoes;
    const nomeSel = cartoesSel.length === 1 && cartoes.length > 1 ? cartoesSel[0].nome : 'todos os cartões';
    const comprasFat = lancamentosFatura(cartoesSel.map((c) => c.id), mes).filter((t) => t.tipo === 'despesa');
    const catFat = {};
    comprasFat.forEach((t) => { catFat[t.categoria] = (catFat[t.categoria] || 0) + t.valor; });
    const totalFat = Object.values(catFat).reduce((x, v) => x + v, 0);
    const topFat = Object.entries(catFat).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const CORES_FAT = ['var(--hc-accent)', '#a78bfa', '#f472b6', '#fbbf24'];
    const maiores = comprasFat.slice().sort((a, b) => b.valor - a.valor).slice(0, 3);
    return `
      <div class="min-w-0 flex-1 flex flex-col gap-5">
        <div>
          <p class="text-[11px] uppercase tracking-wider text-white/45">Onde vai a fatura · ${esc(nomeSel)}</p>
          ${topFat.length ? `
            <div class="hc-geral-fatbar mt-2.5" aria-hidden="true">${topFat.map(([, v], i) => `<span style="flex:${v};background:${CORES_FAT[i]}"></span>`).join('')}${totalFat > topFat.reduce((x, e) => x + e[1], 0) ? `<span style="flex:${totalFat - topFat.reduce((x, e) => x + e[1], 0)};background:rgba(255,255,255,.18)"></span>` : ''}</div>
            <div class="mt-3 space-y-2">
              ${topFat.map(([cat, v], i) => `
                <button type="button" class="w-full flex items-center gap-2.5 text-left text-[12.5px]" data-acao="geral-cat" data-valor="${esc(cat)}">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${CORES_FAT[i]}"></span>
                  <span class="text-white/85 truncate flex-1">${esc(store.nomeCategoria(cat))}</span>
                  <span class="text-[10.5px] text-white/45">${Math.round((v / totalFat) * 100)}%</span>
                  <span class="hc-money font-semibold text-white w-24 text-right">${brl(v)}</span>
                </button>`).join('')}
            </div>` : '<p class="text-xs text-white/50 mt-2">Nenhuma compra na fatura deste mês.</p>'}
        </div>
        ${maiores.length ? `
          <div>
            <p class="text-[11px] uppercase tracking-wider text-white/45">Maiores compras</p>
            <div class="mt-2 divide-y divide-white/[0.06]">
              ${maiores.map((t) => `
                <div class="flex items-center gap-3 py-2">
                  <span class="shrink-0 inline-flex w-8 h-8 items-center justify-center rounded-lg bg-white/[0.06] text-white/70">${ui.icone('cartao', 'w-4 h-4')}</span>
                  <span class="min-w-0 flex-1">
                    <span class="block text-[12.5px] text-white truncate">${esc(t.descricao)}</span>
                    <span class="block text-[10.5px] text-white/45 truncate">${util.fmtData(t.dataCompra || t.data).slice(0, 5)} · ${esc(store.nomeCategoria(t.categoria))}${cartoes.length > 1 ? ` · ${esc((store.conta(t.contaId) || {}).nome || '')}` : ''}</span>
                  </span>
                  <span class="hc-money text-[12.5px] font-semibold text-white">−${brl(t.valor)}</span>
                </div>`).join('')}
            </div>
          </div>` : ''}
      </div>`;
  }

  /** Contas agrupadas por banco: saldo de hoje e entradas/saídas do mês. */
  function gruposBancos(contas, perfil, mes, hoje) {
    const grupos = [];
    contas.forEach((c) => {
      const b = bancoDe(c.nome);
      const chave = b || c.id;
      let g = grupos.find((x) => x.chave === chave);
      if (!g) { g = { chave, banco: b, nome: b ? NOME_BANCO[b] : c.nome, contas: [], saldo: 0, ent: 0, sai: 0 }; grupos.push(g); }
      g.contas.push(c);
      g.saldo += store.saldoContaAte(c.id, hoje);
    });
    store.transacoesVisiveis(perfil).forEach((t) => {
      if (!t.data.startsWith(mes) || t.data > hoje || t.status === 'pendente') return;
      const g = grupos.find((x) => x.contas.some((c) => c.id === t.contaId));
      if (!g) return;
      if (t.tipo === 'receita') g.ent += t.valor;
      else if (t.tipo === 'despesa') g.sai += t.valor;
    });
    grupos.sort((a, b) => b.saldo - a.saldo);
    return grupos;
  }

  /** Prédio do banco com o saldo na fachada e os bancos em órbita (Visão geral e Início). */
  function htmlPalcoBanco(grupos, gSel, fachada, attr, acao) {
    const nOrb = grupos.length;
    const orbita = grupos.map((g, i) => {
      const ang = (360 / Math.max(nOrb, 1)) * i - 90;
      return `<button type="button" class="hc-banco-orb${gSel && gSel.chave === g.chave ? ' is-sel' : ''}" style="--a:${ang.toFixed(1)}deg" ${attr}="${acao}" data-valor="${esc(g.chave)}" aria-pressed="${Boolean(gSel && gSel.chave === g.chave)}" aria-label="${esc(g.nome)}">
          <span class="hc-banco-orb-gira">${htmlSeloBanco(g.nome, g.banco)}</span></button>`;
    }).join('');
    return `
          <div class="hc-banco-palco shrink-0">
            <div class="hc-banco-anel"></div>
            <div class="hc-banco-orbita${gSel ? ' is-parada' : ''}">${orbita}</div>
            <div class="hc-banco-predio" aria-hidden="true">
              <svg viewBox="0 0 160 150" class="w-full h-full">
                <defs>
                  <linearGradient id="hcBancoPedra" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2f55"/><stop offset="1" stop-color="#12142e"/></linearGradient>
                  <linearGradient id="hcBancoBrilho" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="var(--hc-accent)" stop-opacity=".0"/><stop offset=".5" stop-color="var(--hc-accent)" stop-opacity=".9"/><stop offset="1" stop-color="var(--hc-accent)" stop-opacity="0"/></linearGradient>
                </defs>
                <path d="M80 6 L150 42 L10 42 Z" fill="url(#hcBancoPedra)" stroke="var(--hc-accent)" stroke-opacity=".55" stroke-width="1.4" stroke-linejoin="round"/>
                <circle cx="80" cy="29" r="6.5" fill="none" stroke="var(--hc-accent)" stroke-width="1.4"/>
                <path d="M80 25.5v7M78 27h3.2a1.3 1.3 0 0 1 0 2.6h-2.4a1.3 1.3 0 0 0 0 2.6H82" stroke="var(--hc-accent)" stroke-width="1" fill="none" stroke-linecap="round"/>
                <rect x="16" y="44" width="128" height="7" rx="1.5" fill="#1d2046" stroke="rgba(255,255,255,.12)"/>
                ${[26, 50, 74, 98, 122].map((x) => `<rect x="${x}" y="54" width="12" height="62" rx="2" fill="url(#hcBancoPedra)" stroke="rgba(255,255,255,.14)"/><rect x="${x + 2}" y="56" width="2" height="58" fill="rgba(255,255,255,.08)"/>`).join('')}
                <rect x="12" y="118" width="136" height="8" rx="1.5" fill="#1d2046" stroke="rgba(255,255,255,.12)"/>
                <rect x="4" y="127" width="152" height="9" rx="2" fill="#15183a" stroke="rgba(255,255,255,.1)"/>
                <rect x="20" y="44" width="120" height="1.2" fill="url(#hcBancoBrilho)"/>
              </svg>
              <div class="hc-banco-placa">
                <span class="block text-[9.5px] uppercase tracking-wider text-white/55 truncate">${esc(gSel ? gSel.nome : 'Total nos bancos')}</span>
                <span class="block hc-money text-[15px] font-bold ${fachada < 0 ? 'text-rose-300' : 'text-white'}">${fachada < 0 ? '−' : ''}${brl(Math.abs(fachada))}</span>
              </div>
            </div>
          </div>`;
  }

  /** Sua parte da fatura (pessoal): o que é seu inteiro + a sua parte do que é do casal. */
  function parteDaFatura(cartaoIds, mes, perfil) {
    const quem = perfil || ctx.perfil;
    const parte = store.parteNoCasal(quem);
    return lancamentosFatura(cartaoIds, mes, quem).reduce((s, t) => {
      const v = t.escopo === 'casal' ? Math.round(t.valor * parte) : t.escopo === quem ? t.valor : 0;
      return s + (t.tipo === 'despesa' ? v : -v);
    }, 0);
  }

  function faturaDoMes(cartaoIds, mes) {
    const ids = new Set(cartaoIds);
    return store.transacoesVisiveis(ctx.perfil)
      .filter((t) => ids.has(t.contaId) && t.data.startsWith(mes) && t.tipo !== 'transferencia')
      .reduce((s, t) => s + (t.tipo === 'despesa' ? t.valor : -t.valor), 0);
  }

  /** Lançamentos de fatura (cartões escolhidos, mês de referência). */
  function lancamentosFatura(cartaoIds, mes, perfil) {
    const ids = new Set(cartaoIds);
    return store.transacoesVisiveis(perfil || ctx.perfil)
      .filter((t) => ids.has(t.contaId) && t.data.startsWith(mes) && t.tipo !== 'transferencia')
      .sort((a, b) => (b.dataCompra || b.data).localeCompare(a.dataCompra || a.data));
  }

  /** "2.731,34" → partes para mostrar os centavos menores */
  const valorPartes = (c) => {
    const txt = brl(c);
    const i = txt.lastIndexOf(',');
    return i < 0 ? [txt, ''] : [txt.slice(0, i), txt.slice(i)];
  };

  function ordenarParcelas(lista) {
    const ord = estado.ordemParc || 'falta';
    const copia = lista.slice();
    if (ord === 'fim') copia.sort((a, b) => a.ultimoMes.localeCompare(b.ultimoMes) || b.falta - a.falta);
    else if (ord === 'valor') copia.sort((a, b) => b.valor - a.valor);
    else copia.sort((a, b) => b.falta - a.falta);
    return copia;
  }

  function htmlAbaCartoes() {
    const cartoes = store.contasLancaveis(ctx.perfil).filter((c) => c.tipo === 'cartao');
    if (!cartoes.length) {
      return `
        <section class="hc-panel p-6 sm:p-8">
          <h2 class="text-lg font-bold text-white">Sua carteira está vazia</h2>
          <p class="text-sm text-white/60 mt-2">Cadastre os cartões de crédito em <b class="text-white/80">Contas e cadastros</b>. Depois, importe a fatura tocando no cartão: as compras parceladas aparecem aqui.</p>
          <button type="button" class="hc-btn hc-btn-accent mt-4" data-acao="nova-conta">${ui.icone('mais', 'w-3.5 h-3.5')} Novo cartão</button>
        </section>`;
    }
    if (estado.cartao !== 'todos' && !cartoes.some((c) => c.id === estado.cartao)) estado.cartao = 'todos';
    const mesAtual = util.mesAtual();
    const mes = estado.mesCartao || mesAtual;
    const sel = estado.cartao === 'todos' ? cartoes : cartoes.filter((c) => c.id === estado.cartao);
    const selIds = sel.map((c) => c.id);
    const parcelasTodas = parcelasDosCartoes(sel);
    const parcelas = ordenarParcelas(estado.parcCurtas ? parcelasTodas.filter((p) => mesesEntre(mesAtual, p.ultimoMes) <= 3) : parcelasTodas);
    const faltaTotal = parcelasTodas.reduce((s, p) => s + p.falta, 0);
    const doMes = parcelasTodas.filter((p) => p.ultimoMes >= mesAtual);
    const porMes = doMes.reduce((s, p) => s + p.valor, 0);
    const fatura = Math.max(0, faturaDoMes(selIds, mes));
    const qtdFatura = lancamentosFatura(selIds, mes).length;
    const proximos = [1, 2, 3, 4, 5, 6].map((k) => {
      const m = util.addMeses(mesAtual, k);
      return { m, v: parcelasTodas.reduce((s, p) => s + (p.ultimoMes >= m ? p.valor : 0), 0) };
    });
    const maxProx = Math.max(1, ...proximos.map((x) => x.v));
    const nomeMesCurto = (m) => util.nomeMes(m).split(' ')[0].toLowerCase();
    const aberta = Boolean(estado.carteiraAberta);

    const carteiraPalco = htmlCarteira({
      cartoes, sel: estado.cartao, aberta, mes, attr: 'data-acao',
      fatura: (ids) => Math.max(0, faturaDoMes(ids, mes)),
      parte: ctx.perfil !== 'casal' && cartoes.some((c) => c.dono === 'casal') ? (ids) => Math.max(0, parteDaFatura(ids, mes)) : null,
      rodape: (dica) => `
            <button type="button" class="hc-icon-btn" data-acao="mes-cartao" data-valor="-1" aria-label="Fatura do mês anterior">${ui.icone('esq', 'w-4 h-4')}</button>
            <span class="hc-cw-ponto"></span>
            <span data-carteira-dica>${dica}</span>
            <button type="button" class="hc-icon-btn" data-acao="mes-cartao" data-valor="1" aria-label="Fatura do mês seguinte">${ui.icone('dir', 'w-4 h-4')}</button>`,
    });
    const carteira = `
      <section class="hc-panel p-4 sm:p-5">
        <div class="flex items-center justify-between gap-2 px-1">
          <h2 class="text-sm font-semibold text-white">Carteira</h2>
          <button type="button" class="hc-btn hc-btn-sm" data-acao="nova-conta">${ui.icone('mais', 'w-3.5 h-3.5')} Novo cartão</button>
        </div>
        <div class="mt-2 flex flex-col md:flex-row md:items-start gap-6">
          <div class="shrink-0 md:w-[340px]">${carteiraPalco}</div>
          <div class="min-w-0 flex-1 md:pt-3 px-1">${htmlLadoCartoes(cartoes, estado.cartao, mes)}</div>
        </div>
      </section>`;

    const tile = (acao, titulo, valor, nota, cor) => `
      <button type="button" class="hc-panel hc-tile p-4 text-left" data-acao="${acao}">
        <span class="flex items-center justify-between gap-1 text-xs text-white/55">${titulo}<span class="text-white/35">${ui.icone('dir', 'w-3.5 h-3.5')}</span></span>
        <span class="block text-xl font-bold mt-1 hc-money ${cor || 'text-white'}">${valor}</span>
        <span class="block text-[11px] text-white/45 mt-0.5">${nota}</span>
      </button>`;

    const resumo = `
      <div class="grid grid-cols-2 gap-3">
        ${tile('ver-fatura', `Fatura de ${esc(nomeMesCurto(mes))}`, brl(fatura), `${plural(qtdFatura, 'lançamento', 'lançamentos')} · ver`)}
        ${tile('ver-parc-mes', 'Parcelas no mês', brl(porMes), `${plural(doMes.length, 'compra parcelada', 'compras parceladas')}`)}
        ${tile('ver-falta', 'Falta pagar', brl(faltaTotal), 'em parcelas futuras · ver por mês', 'text-amber-200')}
        <div class="hc-panel p-4">
          <div class="text-xs text-white/55 mb-1">Próximos meses <span class="text-white/35">(toque no mês)</span></div>
          <div class="flex items-end gap-1.5 h-16">
            ${proximos.map((x) => `
              <button type="button" class="hc-barra-mes" data-acao="ver-mes-parc" data-valor="${x.m}" title="${esc(util.nomeMes(x.m))}: ${brl(x.v)}" aria-label="${esc(util.nomeMes(x.m))}: ${brl(x.v)}">
                <span style="height:${Math.max(6, Math.round((x.v / maxProx) * 100))}%"></span>
              </button>`).join('')}
          </div>
          <div class="flex gap-1.5 mt-1">${proximos.map((x) => `<span class="flex-1 text-center text-[9.5px] text-white/45">${esc(util.nomeMes(x.m).slice(0, 3))}</span>`).join('')}</div>
        </div>
      </div>`;

    const ordemBtn = (id, nome) => `<button type="button" class="hc-chip-sel !py-1.5 !text-[12px]${(estado.ordemParc || 'falta') === id ? ' is-ativo' : ''}" data-acao="ordem-parc" data-valor="${id}">${nome}</button>`;
    const avatar = (p) => {
      const [c1] = corCartao(p.conta || { nome: '', id: 'x' });
      const letra = (p.nome.replace(/[^a-z0-9À-ú]/gi, '').charAt(0) || '?').toUpperCase();
      return `<span class="hc-parc-avatar" style="--c1:${c1}">${esc(letra)}<span class="hc-parc-dot" style="background:${c1}"></span></span>`;
    };
    const lista = `
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 class="text-sm font-semibold text-white">Parcelas${estado.cartao === 'todos' ? '' : ` · ${esc(sel[0].nome)}`} <span class="text-white/45 font-normal">(${parcelas.length})</span></h2>
          <div class="flex flex-wrap gap-1.5">
            ${ordemBtn('falta', 'Falta mais')}${ordemBtn('fim', 'Termina antes')}${ordemBtn('valor', 'Maior parcela')}
            <button type="button" class="hc-chip-sel !py-1.5 !text-[12px]${estado.parcCurtas ? ' is-ativo' : ''}" data-acao="parc-curtas">Acabam em até 3 meses</button>
          </div>
        </div>
        ${parcelas.length ? parcelas.map((p) => `
          <button type="button" class="hc-panel hc-parc w-full text-left p-4" data-acao="editar" data-id="${esc(p.t.id)}">
            <span class="flex items-center gap-3">
              ${avatar(p)}
              <span class="min-w-0 flex-1">
                <span class="block text-[14px] font-semibold text-white truncate">${esc(p.nome)}</span>
                <span class="block text-[13px] text-white/55">${p.n} de ${p.total}${estado.cartao === 'todos' && p.conta ? ` · ${esc(p.conta.nome)}` : ''}</span>
              </span>
              <span class="text-[15px] font-bold text-white hc-money shrink-0">${brl(p.valor)}</span>
            </span>
            <span class="hc-parc-barra mt-3" aria-hidden="true"><span style="width:${Math.round((p.n / p.total) * 100)}%"></span></span>
            <span class="flex justify-between gap-2 mt-2 text-[12.5px]">
              <span class="text-white/55">Pago: <span class="hc-money text-white/80">${brl(p.pago)}</span></span>
              <span class="text-white/55">Falta: <span class="hc-money text-white/80">${brl(p.falta)}</span></span>
            </span>
            <span class="block text-[12px] text-white/45 mt-2">${p.n >= p.total ? 'Última parcela neste mês' : `Última parcela em ${esc(util.nomeMes(p.ultimoMes))}`}</span>
          </button>`).join('') : `
          <div class="hc-panel p-5 text-xs text-white/55 leading-relaxed">${estado.parcCurtas ? 'Nenhuma parcela acaba nos próximos 3 meses.' : `Nenhuma compra parcelada encontrada${estado.cartao === 'todos' ? ' nos cartões' : ' neste cartão'}. Elas aparecem quando a fatura importada traz a parcela na descrição (ex.: "LOJA 03/10").`}</div>`}
      </section>`;

    return carteira + resumo + lista;
  }

  /* Detalhes ao tocar nos resumos dos cartões */
  function cartoesSelecionados() {
    const cartoes = store.contasLancaveis(ctx.perfil).filter((c) => c.tipo === 'cartao');
    return estado.cartao === 'todos' ? cartoes : cartoes.filter((c) => c.id === estado.cartao);
  }

  function linhaDetalhe(t, dir, sub, nome) {
    return `
      <button type="button" class="hc-row w-full text-left px-2 py-2" data-abrir="${esc(t.id)}">
        <span class="min-w-0 flex-1">
          <span class="block text-[13px] text-white truncate">${esc(nome || t.descricao)}</span>
          <span class="block text-[11px] text-white/45 truncate">${sub}</span>
        </span>
        <span class="text-[13px] hc-money shrink-0 ${t.tipo === 'receita' ? 'text-emerald-300' : 'text-white'}">${dir}</span>
      </button>`;
  }

  function modalDetalhe(titulo, subtitulo, corpo, extra) {
    ui.modal({
      titulo, subtitulo, largura: 'max-w-lg', corpo: `<div class="space-y-3">${corpo}</div>`,
      aoMontar: (painel, fechar) => {
        if (extra) extra(painel, fechar);
        painel.querySelectorAll('[data-abrir]').forEach((b) => b.addEventListener('click', () => {
          const t = store.transacao(b.dataset.abrir);
          fechar();
          if (t) abrirFormTransacao(t);
        }));
      },
    });
  }

  function abrirDetalheFatura() {
    const sel = cartoesSelecionados();
    const mes = estado.mesCartao || util.mesAtual();
    const lista = lancamentosFatura(sel.map((c) => c.id), mes);
    const porCat = new Map();
    lista.filter((t) => t.tipo === 'despesa').forEach((t) => porCat.set(t.categoria, (porCat.get(t.categoria) || 0) + t.valor));
    const cats = [...porCat.entries()].sort((a, b) => b[1] - a[1]);
    const maior = Math.max(1, ...cats.map((x) => x[1]));
    const total = Math.max(0, faturaDoMes(sel.map((c) => c.id), mes));
    modalDetalhe(`Fatura de ${util.nomeMes(mes)}`, `${sel.length === 1 ? sel[0].nome : 'Todos os cartões'} · ${brl(total)}`, lista.length ? `
      <div class="space-y-1.5">
        ${cats.slice(0, 6).map(([cat, v]) => `
          <div class="text-[12px]">
            <div class="flex justify-between gap-2"><span class="text-white/75 truncate">${esc(store.nomeCategoria(cat))}</span><span class="hc-money text-white/80">${brl(v)}</span></div>
            <div class="hc-parc-barra mt-1"><span style="width:${Math.round((v / maior) * 100)}%"></span></div>
          </div>`).join('')}
      </div>
      <div class="max-h-80 overflow-y-auto divide-y divide-white/[0.05] rounded-xl border border-white/[0.08]">
        ${lista.map((t) => linhaDetalhe(t, `${t.tipo === 'receita' ? '+' : ''}${brl(t.valor)}`, `${util.fmtData(t.dataCompra || t.data)} · ${esc(store.nomeCategoria(t.categoria))}${sel.length > 1 && store.conta(t.contaId) ? ` · ${esc(store.conta(t.contaId).nome)}` : ''}`)).join('')}
      </div>` : '<p class="text-xs text-white/55">Nenhum lançamento nesta fatura. Importe a fatura tocando no cartão em Contas e cadastros.</p>');
  }

  function abrirDetalheParcelas(mesAlvo) {
    const sel = cartoesSelecionados();
    const mesAtual = util.mesAtual();
    const alvo = mesAlvo || mesAtual;
    const lista = parcelasDosCartoes(sel).filter((p) => p.ultimoMes >= alvo).sort((a, b) => b.valor - a.valor);
    const total = lista.reduce((s, p) => s + p.valor, 0);
    const k = mesesEntre(mesAtual, alvo);
    modalDetalhe(`Parcelas de ${util.nomeMes(alvo)}`, `${plural(lista.length, 'parcela', 'parcelas')} · ${brl(total)}`, lista.length ? `
      <div class="max-h-96 overflow-y-auto divide-y divide-white/[0.05] rounded-xl border border-white/[0.08]">
        ${lista.map((p) => linhaDetalhe(p.t, brl(p.valor), `parcela ${Math.min(p.total, p.n + k)} de ${p.total}${p.ultimoMes === alvo ? ' · última' : ''}${sel.length > 1 && p.conta ? ` · ${esc(p.conta.nome)}` : ''}`, p.nome)).join('')}
      </div>` : '<p class="text-xs text-white/55">Nenhuma parcela neste mês.</p>');
  }

  function abrirDetalheFalta() {
    const sel = cartoesSelecionados();
    const mesAtual = util.mesAtual();
    const parc = parcelasDosCartoes(sel);
    const ultimo = parc.reduce((m, p) => (p.ultimoMes > m ? p.ultimoMes : m), mesAtual);
    const meses = [];
    for (let m = util.addMeses(mesAtual, 1); m <= ultimo; m = util.addMeses(m, 1)) {
      meses.push({ m, v: parc.reduce((s, p) => s + (p.ultimoMes >= m ? p.valor : 0), 0), acabam: parc.filter((p) => p.ultimoMes === m).length });
    }
    const maior = Math.max(1, ...meses.map((x) => x.v));
    const total = parc.reduce((s, p) => s + p.falta, 0);
    modalDetalhe('Falta pagar', `${brl(total)} em parcelas · ${sel.length === 1 ? sel[0].nome : 'todos os cartões'}`, meses.length ? `
      <p class="text-[11px] text-white/50">Quanto das próximas faturas já está comprometido com parcelas. Toque num mês para ver quais são.</p>
      <div class="space-y-2">
        ${meses.map((x) => `
          <button type="button" class="w-full text-left" data-mes-falta="${x.m}">
            <div class="flex justify-between gap-2 text-[12.5px]"><span class="text-white/80">${esc(util.nomeMes(x.m))}${x.acabam ? ` <span class="text-emerald-300/80 text-[11px]">· ${plural(x.acabam, 'acaba', 'acabam')}</span>` : ''}</span><span class="hc-money text-white">${brl(x.v)}</span></div>
            <div class="hc-parc-barra mt-1"><span style="width:${Math.round((x.v / maior) * 100)}%"></span></div>
          </button>`).join('')}
      </div>` : '<p class="text-xs text-white/55">Nenhuma parcela para os próximos meses.</p>', (painel, fechar) => {
      painel.querySelectorAll('[data-mes-falta]').forEach((b) => b.addEventListener('click', () => {
        fechar();
        setTimeout(() => abrirDetalheParcelas(b.dataset.mesFalta), 220);
      }));
    });
  }

  function htmlResultadoConciliacao() {
    const c = estado.conc;
    const r = c.resultado;
    const conta = store.conta(c.contaId);
    const aConciliar = r.encontrados.filter((e) => !e.jaConciliado).length;
    const jaConciliados = r.encontrados.length - aConciliar;
    const selecionados = c.selecionados.size;
    // Já conciliados que estão no mês errado (fatura): mudam para o mês do vencimento
    const aMover = r.encontrados.filter((e) => e.jaConciliado && e.linha.dataCompra && e.t.data !== e.linha.data).length;
    const aParcelar = r.encontrados.filter((e) => e.jaConciliado && parcelaQueFalta(e)).length;
    const nadaAFazer = aConciliar + selecionados + aMover + aParcelar === 0;

    const tile = (titulo, numero, nota, cor) => `
      <div class="p-4 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
        <div class="text-xs text-white/55">${titulo}</div>
        <div class="text-2xl font-bold mt-1 ${cor}">${numero}</div>
        <div class="text-[11px] text-white/50 mt-1">${nota}</div>
      </div>`;

    const contaDaConc = store.conta(c.contaId);
    const contaPessoal = contaDaConc && contaDaConc.dono !== 'casal' ? contaDaConc : null;
    const secNovos = r.novos.length ? `
      <section class="hc-panel p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2 px-1">
          <div>
            <h3 class="text-sm font-semibold text-white">Novos no extrato</h3>
            <p class="text-[11px] text-white/50">Não existem no Home Center. Marque os que devem entrar (já como conciliados).${contaPessoal ? ' Conta pessoal: troque para <b class="text-white/75">Casal</b> o que é dos dois.' : ''}</p>
          </div>
          <div class="flex gap-1.5">
            <button type="button" class="hc-btn hc-btn-sm" data-acao="conc-todos">Marcar todos</button>
            <button type="button" class="hc-btn hc-btn-sm" data-acao="conc-nenhum">Nenhum</button>
          </div>
        </div>
        <div class="mt-2 divide-y divide-white/[0.06]">
          ${r.novos.map((n) => {
            const tipo = n.linha.valor < 0 ? 'despesa' : 'receita';
            const marcado = c.selecionados.has(n.i);
            return `
              <div class="hc-conc-linha${marcado ? '' : ' is-off'}">
                <label class="flex items-start gap-3 min-w-0 flex-1 cursor-pointer">
                  <input type="checkbox" class="hc-check mt-0.5" data-conc-novo="${n.i}"${marcado ? ' checked' : ''}>
                  <span class="min-w-0">
                    <span class="block text-[13px] text-white truncate">${esc(n.linha.descricao)}</span>
                    <span class="block text-[11px] text-white/50">${util.fmtData(n.linha.data)}${n.linha.dataCompra && !c.vencimento ? ` · crédito em ${util.fmtData(n.linha.dataCompra)}` : ''}${c.dicas[n.i] ? ` · <span class="text-amber-300">${esc(c.dicas[n.i])}</span>` : ''}</span>
                  </span>
                </label>
                ${c.transferencias && c.transferencias[n.i] && c.investir && c.investir[n.i]
                  ? `<label class="w-full sm:w-52"><span class="block text-[10px] text-emerald-300/80 mb-0.5">${c.investir[n.i] === 'aporte' ? 'Aplicação → aporte em' : 'Resgate ← veio de'}</span>
                      <select class="hc-field !py-1.5 !text-xs w-full" data-conc-transf="${n.i}" aria-label="Investimento de ${esc(n.linha.descricao)}">
                        ${nomeCaixinha(n.linha.descricao) && !investimentoPorNome(nomeCaixinha(n.linha.descricao)) ? opcao(NOVO_INVEST + nomeCaixinha(n.linha.descricao), `Criar caixinha “${nomeCaixinha(n.linha.descricao)}”`, c.transferencias[n.i]) : ''}
                        ${investimentosPara(store.conta(c.contaId), n.linha.descricao).map((x) => opcao(x.id, x.nome, c.transferencias[n.i])).join('')}
                        ${opcao('', 'Não é investimento', c.transferencias[n.i])}
                      </select></label>`
                  : c.entre && c.entre[n.i]
                  ? `<div class="w-full sm:w-52 flex flex-col gap-1.5"><label><span class="block text-[10px] ${c.transferencias[n.i] ? 'text-emerald-300/80' : 'text-white/50'} mb-0.5">${n.linha.valor < 0 ? 'Transferência → vai para' : 'Transferência ← veio de'}${c.entre[n.i].pontos ? ` <span class="text-white/45">(${esc(sinaisEntreContas(c.entre[n.i]))})</span>` : ''}</span>
                      <select class="hc-field !py-1.5 !text-xs w-full" data-conc-transf="${n.i}" aria-label="Conta da transferência ${esc(n.linha.descricao)}">
                        ${opcao(c.entre[n.i].conta.id, c.entre[n.i].conta.nome, c.transferencias[n.i] || '')}
                        ${contasDeTransferencia(store.conta(c.contaId)).filter((x) => x.id !== c.entre[n.i].conta.id).map((x) => opcao(x.id, x.nome, c.transferencias[n.i] || '')).join('')}
                        ${opcao('', 'Não é transferência', c.transferencias[n.i] || '')}
                      </select></label>${c.transferencias[n.i] ? (c.entre[n.i].par && c.entre[n.i].conta.id === c.transferencias[n.i] ? '<span class="block text-[10px] text-white/45">Junta com o lançamento já importado na outra conta.</span>' : '') : `<select class="hc-field !py-1.5 !text-xs w-full" data-conc-cat="${n.i}" aria-label="Categoria de ${esc(n.linha.descricao)}">${opcoesCategoria(tipo, c.categorias[n.i], true)}</select>`}</div>`
                  : c.transferencias && c.transferencias[n.i]
                  ? `<label class="w-full sm:w-52"><span class="block text-[10px] text-white/50 mb-0.5">Pagamento da fatura → transferência para</span>
                      <select class="hc-field !py-1.5 !text-xs w-full" data-conc-transf="${n.i}" aria-label="Cartão pago por ${esc(n.linha.descricao)}">
                        ${cartoesParaPagamento(store.conta(c.contaId)).map((x) => opcao(x.id, x.nome, c.transferencias[n.i])).join('')}
                      </select></label>`
                  : `${contaPessoal ? `<select class="hc-field !py-1.5 !text-xs w-full sm:w-24" data-conc-escopo="${n.i}" aria-label="Quem vê ${esc(n.linha.descricao)}">
                        ${opcao(contaPessoal.dono, 'Meu', (c.escopos && c.escopos[n.i]) || contaPessoal.dono)}${opcao('casal', 'Casal', (c.escopos && c.escopos[n.i]) || contaPessoal.dono)}
                      </select>` : ''}<select class="hc-field !py-1.5 !text-xs w-full sm:w-52" data-conc-cat="${n.i}" aria-label="Categoria de ${esc(n.linha.descricao)}">${opcoesCategoria(tipo, c.categorias[n.i], true)}</select>`}
                <span class="text-[13px] text-right sm:w-28 shrink-0">${htmlValorAssinado(n.linha.valor)}</span>
              </div>`;
          }).join('')}
        </div>
      </section>` : '';

    const secEncontrados = r.encontrados.length ? `
      <section class="hc-panel p-4 sm:p-5">
        <div class="px-1">
          <h3 class="text-sm font-semibold text-white">Encontrados no Home Center</h3>
          <p class="text-[11px] text-white/50">Mesmo valor e data próxima. Os pendentes serão marcados como conciliados.</p>
        </div>
        <div class="mt-2 divide-y divide-white/[0.06]">
          ${r.encontrados.map((e) => `
            <div class="hc-conc-linha">
              <div class="min-w-0 flex-1">
                <span class="block text-[13px] text-white truncate">${esc(e.t.descricao)}</span>
                <span class="block text-[11px] text-white/50 truncate">Extrato: ${esc(e.linha.descricao)} · ${util.fmtData(e.linha.data)}${e.dias ? ` (${Math.abs(e.dias)} ${Math.abs(e.dias) === 1 ? 'dia' : 'dias'} de diferença)` : ''}</span>
              </div>
              <span class="hc-chip ${e.jaConciliado ? '' : 'hc-chip-ok'} shrink-0">${e.jaConciliado ? 'Já conciliado' : 'Vai conciliar'}</span>
              <span class="text-[13px] text-right sm:w-28 shrink-0">${htmlValorAssinado(e.linha.valor)}</span>
            </div>`).join('')}
        </div>
      </section>` : '';

    const estimadas = recargasParaTrocar(c);
    const creditos = r.novos.filter((n) => n.linha.valor > 0 && c.selecionados.has(n.i));
    const secRecarga = estimadas.length ? `
      <section class="hc-panel p-4 sm:p-5">
        <label class="flex items-start gap-3 cursor-pointer px-1">
          <input type="checkbox" class="hc-check mt-0.5" data-conc-trocar${c.trocarRecarga ? ' checked' : ''}>
          <span class="min-w-0">
            <span class="block text-sm font-semibold text-white">Trocar a recarga estimada pelos créditos do extrato</span>
            <span class="block text-[11px] text-white/55 mt-0.5">${estimadas.map((t) => `${esc(util.nomeMes(util.mesDe(t.data)))}: estimado ${brl(t.valor)}`).join(' · ')} → real ${brl(creditos.filter((n) => estimadas.some((t) => util.mesDe(t.data) === util.mesDe(n.linha.data))).reduce((s, n) => s + n.linha.valor, 0))} (${plural(creditos.length, 'crédito', 'créditos')}). A estimativa é apagada para não contar em dobro.</span>
          </span>
        </label>
      </section>` : '';

    const secSemPar = r.semPar.length ? `
      <section class="hc-panel p-4 sm:p-5">
        <div class="px-1">
          <h3 class="text-sm font-semibold text-white">Sem correspondência no extrato</h3>
          <p class="text-[11px] text-white/50">Pendentes desta conta entre ${util.fmtData(r.inicio)} e ${util.fmtData(r.fim)} que o banco não mostrou. Clique para revisar.</p>
        </div>
        <div class="mt-2">${r.semPar.map(htmlLinha).join('')}</div>
      </section>` : '';

    return `
      <section class="hc-panel p-5 sm:p-6">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <span class="hc-chip hc-chip-accent">Simulação — nada foi gravado ainda</span>
            <h2 class="text-base font-bold text-white mt-2 truncate">${esc(conta ? conta.nome : 'Conta')} · ${esc(c.nome)}</h2>
            <p class="text-xs text-white/55 mt-1">${plural(c.linhas.length, 'linha', 'linhas')}${c.vencimento ? '' : ` de ${util.fmtData(r.inicio)} a ${util.fmtData(r.fim)}`} · ${c.formato.toUpperCase()}${c.inverter ? ' · sinais invertidos (fatura)' : ''}</p>
            ${c.vencimento ? `
              <label class="mt-3 flex flex-wrap items-center gap-2">
                <span class="text-xs text-white/70">Vencimento da fatura</span>
                <input type="date" class="hc-field !py-1 !text-xs !w-auto" data-conc-venc value="${esc(c.vencimento)}">
                <span class="text-[11px] ${c.vencimentoEstimado ? 'text-amber-300' : 'text-white/50'}">${c.vencimentoEstimado
                  ? 'Estimado (não veio do PDF) — confira. Todas as compras entram neste mês.'
                  : 'Lido da fatura. Todas as compras entram neste mês; a data da compra fica guardada.'}</span>
              </label>` : ''}
          </div>
          <div class="flex flex-wrap gap-2">
            ${c.formato !== 'ofx' ? '<button type="button" class="hc-btn hc-btn-sm" data-acao="conc-inverter" title="Use se as saídas apareceram como entradas (ou o contrário)">Inverter sinais</button>' : ''}
            <button type="button" class="hc-btn hc-btn-sm" data-acao="conc-cancelar">Cancelar</button>
            <button type="button" class="hc-btn hc-btn-accent" data-acao="conc-aplicar"${nadaAFazer ? ' disabled' : ''}>
              ${nadaAFazer ? 'Nada para aplicar' : `Aplicar · ${aConciliar} + ${selecionados} novo${selecionados === 1 ? '' : 's'}${aMover ? ` · ${aMover} para o mês da fatura` : ''}${aParcelar ? ` · ${aParcelar} com parcela` : ''}`}
            </button>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
          ${tile('Encontrados', r.encontrados.length, `${aConciliar} a conciliar · ${jaConciliados} já estavam${aMover ? ` · ${aMover} mudam para o mês da fatura` : ''}${aParcelar ? ` · ${aParcelar} ganham a parcela` : ''}`, 'text-emerald-300')}
          ${tile('Novos no extrato', r.novos.length, `${selecionados} selecionado${selecionados === 1 ? '' : 's'} para importar`, 'hc-accent-text')}
          ${tile('Sem correspondência', r.semPar.length, 'Pendentes do período fora do extrato', r.semPar.length ? 'text-amber-300' : 'text-white')}
        </div>
        ${htmlTotaisConciliacao(c, conta)}
      </section>
      ${secRecarga}
      ${secNovos}
      ${secEncontrados}
      ${secSemPar}`;
  }

  /** Soma do que foi lido do arquivo, para conferir com o total da fatura/extrato. */
  function htmlTotaisConciliacao(c, conta) {
    const saidas = c.linhas.filter((l) => l.valor < 0).reduce((s, l) => s - l.valor, 0);
    const entradas = c.linhas.filter((l) => l.valor > 0).reduce((s, l) => s + l.valor, 0);
    const cartao = conta && conta.tipo === 'cartao';
    const liquido = saidas - entradas; // no cartão: quanto a fatura soma
    const selecionados = [...c.selecionados].map((i) => c.linhas[i]).filter(Boolean);
    const somaSel = selecionados.reduce((s, l) => s + l.valor, 0);
    let comparacao = '';
    if (c.totalDocumento) {
      const lido = cartao ? liquido : entradas - saidas;
      const diferenca = Math.abs(Math.abs(lido) - c.totalDocumento);
      comparacao = diferenca <= 1
        ? `<div class="mt-3 p-3 rounded-xl bg-emerald-400/10 border border-emerald-400/25 text-xs text-emerald-200">✓ Bate com o total do documento: <b class="hc-money">${brl(c.totalDocumento)}</b></div>`
        : `<div class="mt-3 p-3 rounded-xl bg-amber-400/10 border border-amber-400/25 text-xs text-amber-100 leading-relaxed">Total do documento: <b class="hc-money">${brl(c.totalDocumento)}</b> · diferença de <b class="hc-money">${brl(diferenca)}</b>. Pode ser saldo anterior, encargos, IOF ou algum lançamento que a leitura não pegou — confira a lista abaixo.</div>`;
    }
    return `
      <div class="mt-4 p-4 rounded-2xl bg-white/[0.03] border border-white/10">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <span class="text-xs text-white/60">${cartao ? 'Total da fatura lido' : 'Resultado do período lido'}</span>
          <b class="hc-money text-xl text-white">${brl(cartao ? liquido : entradas - saidas)}</b>
        </div>
        <div class="text-[11px] text-white/50 mt-1">
          ${cartao ? `${brl(saidas)} em compras${entradas ? ` − ${brl(entradas)} em estornos/créditos` : ''}` : `${brl(entradas)} de entradas − ${brl(saidas)} de saídas`}
          · ${plural(c.linhas.length, 'lançamento', 'lançamentos')}${selecionados.length ? ` · selecionados para importar: <span class="hc-money">${brl(Math.abs(somaSel))}</span>` : ''}
        </div>
        ${comparacao}
      </div>`;
  }

  /** Janela "Zerar importações do banco": escolhe a conta, mostra o que vai acontecer e confirma. */
  function abrirDesfazerImportacoes() {
    const perfil = ctx.perfil;
    const contas = store.contasLancaveis(perfil)
      .filter((c) => store.desfazerImportacoes(c.id, perfil, true).apagados + store.desfazerImportacoes(c.id, perfil, true).revertidos > 0);
    const resumo = (contaId) => {
      const r = store.desfazerImportacoes(contaId || null, perfil, true);
      if (!r.apagados && !r.revertidos) return 'Nada importado nesta seleção.';
      return `${plural(r.apagados, 'lançamento importado será apagado', 'lançamentos importados serão apagados')}`
        + (r.revertidos ? ` e ${plural(r.revertidos, 'lançamento seu volta', 'lançamentos seus voltam')} a ficar pendente${r.revertidos === 1 ? '' : 's'} (na data original)` : '')
        + '. Depois é só importar de novo.';
    };
    ui.modal({
      titulo: 'Zerar importações do banco',
      subtitulo: store.slotSessao
        ? 'Apaga só o que VOCÊ importou de extratos e faturas (OFX, CSV ou PDF). O que você lançou à mão continua, e o que a outra pessoa importou não é mexido.'
        : 'Apaga o que veio de extratos e faturas (OFX, CSV ou PDF). O que você lançou à mão continua.',
      largura: 'max-w-md',
      corpo: `
        <form data-zerar class="space-y-4" novalidate>
          <label class="block"><span class="hc-label">Conta</span>
            <select name="conta" class="hc-field">
              <option value="">Todas as contas</option>
              ${contas.map((c) => opcao(c.id, `${c.nome} · ${tipoContaNome(c.tipo)}`, '')).join('')}
            </select></label>
          <p class="text-xs text-white/70 leading-relaxed" data-resumo>${esc(resumo(''))}</p>
          ${store.slotSessao ? '<p class="text-[11px] text-white/45">O que você importou numa conta do casal some para os dois; importações da outra pessoa ficam intactas.</p>' : ''}
          <div class="flex justify-end gap-2">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-danger">Zerar</button>
          </div>
        </form>`,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('[data-zerar]');
        const texto = painel.querySelector('[data-resumo]');
        form.elements.conta.addEventListener('change', () => { texto.textContent = resumo(form.elements.conta.value); });
        painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const r = store.desfazerImportacoes(form.elements.conta.value || null, perfil);
          fechar();
          estado.conc = null;
          estado.filtro = filtroVazio();
          render(false);
          ctx.toast(r.apagados || r.revertidos
            ? `Pronto: ${plural(r.apagados, 'importado apagado', 'importados apagados')}${r.revertidos ? `, ${plural(r.revertidos, 'lançamento voltou', 'lançamentos voltaram')} a pendente` : ''}.`
            : 'Não havia nada importado para zerar.');
        });
      },
    });
  }

  /* ---------- Aba: Contas e cadastros ---------- */
  const ICONE_CONTA = { corrente: 'banco', cartao: 'cartao', poupanca: 'cofrinho', carteira: 'nota', beneficio: 'cartao', investimento: 'alvo' };
  const ICONE_ENTIDADE = { casa: 'casa', carro: 'carro', pet: 'pet', pessoa: 'pessoa', projeto: 'pasta', caixinha: 'alvo' };

  function htmlAbaCadastros() {
    const perfil = ctx.perfil;
    const contas = store.contasLancaveis(perfil);
    const ents = store.entidadesLancaveis(perfil);
    const ano = util.hoje().slice(0, 4);
    const gastoNoAno = (id) => store.transacoes()
      .filter((t) => t.entidadeId === id && t.tipo === 'despesa' && t.data.startsWith(ano) && store.podeVer(t.escopo, perfil))
      .reduce((s, t) => s + t.valor, 0);
    const meta = store.dados.config.metaMensal[perfil] || 0;
    const temExemplo = store.temExemplo();

    const linhaCadastro = (acao, id, icone, nome, sub, direita) => `
      <button type="button" class="hc-row-main hc-row w-full" data-acao="${acao}" data-id="${esc(id)}">
        <span class="hc-row-ico">${ui.icone(icone)}</span>
        <span class="min-w-0 flex-1">
          <span class="block text-[13.5px] font-medium text-white truncate">${esc(nome)}</span>
          <span class="block text-[11px] text-white/50 truncate">${sub}</span>
        </span>
        <span class="text-right shrink-0">${direita}</span>
      </button>`;

    return `
      <div class="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section class="hc-panel p-5 sm:p-6">
          <div class="flex items-start justify-between gap-3 mb-3">
            <div>
              <h2 class="text-sm font-semibold text-white">Contas e cartões</h2>
              <p class="text-[11px] text-white/50 mt-0.5">Saldo = saldo inicial + entradas − saídas ± transferências.</p>
            </div>
            <button type="button" class="hc-btn hc-btn-accent hc-btn-sm" data-acao="nova-conta">${ui.icone('mais', 'w-3.5 h-3.5')} Nova conta</button>
          </div>
          ${contas.length ? contas.map((c) => {
            const saldo = store.saldoConta(c.id);
            const direita = c.tipo === 'cartao'
              ? `<span class="hc-money text-[13px] font-semibold ${saldo < 0 ? 'text-white' : 'text-white/60'}">${brl(Math.max(0, -saldo))}</span><span class="block text-[10.5px] text-white/45">em aberto</span>`
              : `<span class="hc-money text-[13px] font-semibold ${saldo < 0 ? 'text-rose-300' : 'text-white'}">${saldo < 0 ? '−' : ''}${brl(Math.abs(saldo))}</span><span class="block text-[10.5px] text-white/45">saldo</span>`;
            return linhaCadastro('editar-conta', c.id, ICONE_CONTA[c.tipo] || 'cartao', c.nome, `${esc(tipoContaNome(c.tipo))} · ${esc(nomePerfil(c.dono))}${c.exemplo ? ' · exemplo' : ''}`, direita);
          }).join('') : '<p class="text-xs text-white/50 py-4">Nenhuma conta cadastrada.</p>'}
        </section>

        <section class="hc-panel p-5 sm:p-6">
          <div class="flex items-start justify-between gap-3 mb-3">
            <div>
              <h2 class="text-sm font-semibold text-white">Entidades</h2>
              <p class="text-[11px] text-white/50 mt-0.5">Ativos e dependentes que recebem gastos: casa, carro, pet, pessoas, projetos.</p>
            </div>
            <button type="button" class="hc-btn hc-btn-accent hc-btn-sm" data-acao="nova-entidade">${ui.icone('mais', 'w-3.5 h-3.5')} Nova entidade</button>
          </div>
          ${ents.length ? ents.map((e) => linhaCadastro('editar-entidade', e.id, ICONE_ENTIDADE[e.tipo] || 'pasta', e.nome,
            `${esc(tipoEntidadeNome(e.tipo))} · ${esc(nomePerfil(e.escopo))}${e.exemplo ? ' · exemplo' : ''}`,
            `<span class="hc-money text-[13px] font-semibold text-white">${brl(gastoNoAno(e.id))}</span><span class="block text-[10.5px] text-white/45">gasto em ${ano}</span>`)).join('')
            : '<p class="text-xs text-white/50 py-4">Nenhuma entidade ainda. Crie "Casa", "Carro" ou o nome do pet para vincular gastos automaticamente.</p>'}
        </section>

        <section class="hc-panel p-5 sm:p-6">
          <h2 class="text-sm font-semibold text-white">Meta de gastos mensais</h2>
          <p class="text-[11px] text-white/50 mt-0.5">Vale para o escopo ativo: <b class="text-white/80">${esc(nomePerfil(perfil))}</b>. Aparece no Início e nos indicadores do Financeiro.</p>
          <form id="fin-meta-form" class="flex items-end gap-2 mt-4">
            <label class="flex-1">
              <span class="hc-label">Limite de saídas por mês (R$)</span>
              <input name="meta" class="hc-field" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="Ex.: 4.500,00" value="${meta ? util.centavosParaTexto(meta) : ''}">
            </label>
            <button type="submit" class="hc-btn hc-btn-accent !py-2.5">Salvar</button>
          </form>
        </section>

        <section class="hc-panel p-5 sm:p-6">
          <h2 class="text-sm font-semibold text-white">Divisão dos gastos do casal</h2>
          <p class="text-[11px] text-white/50 mt-0.5">Na visão pessoal, cada um vê a sua parte dos gastos do casal (cartão, aluguel…). Entradas do casal não contam como entrada pessoal.</p>
          <form id="fin-divisao-form" class="flex items-end gap-2 mt-4">
            <label class="flex-1">
              <span class="hc-label">Parte de ${esc(nomePerfil('perfil1'))} (%)</span>
              <input name="p1" type="number" min="0" max="100" step="1" class="hc-field" value="${Math.round(store.parteNoCasal('perfil1') * 100)}">
            </label>
            <label class="flex-1">
              <span class="hc-label">Parte de ${esc(nomePerfil('perfil2'))} (%)</span>
              <input class="hc-field opacity-70" value="${Math.round(store.parteNoCasal('perfil2') * 100)}" disabled>
            </label>
            <button type="submit" class="hc-btn hc-btn-accent !py-2.5">Salvar</button>
          </form>
        </section>

        <section class="hc-panel p-5 sm:p-6">
          <h2 class="text-sm font-semibold text-white">Dados e backup</h2>
          <p class="text-[11px] text-white/50 mt-0.5 leading-relaxed">${store.slotSessao ? 'Os dados ficam <b class="text-white/80">na nuvem da família</b> e aparecem em todos os aparelhos em que vocês entrarem. Exportar um backup de vez em quando continua sendo uma boa ideia.' : 'Por enquanto os dados ficam <b class="text-white/80">só neste navegador</b>. Exporte um backup de vez em quando — limpar o histórico do navegador apaga tudo.'}</p>
          ${store.erro ? '<p class="text-xs text-rose-300 mt-2">Atenção: o navegador recusou a última gravação. Exporte um backup agora.</p>' : ''}
          <div class="flex flex-wrap gap-2 mt-4">
            <button type="button" class="hc-btn" data-acao="exportar">${ui.icone('download', 'w-3.5 h-3.5')} Exportar backup</button>
            <button type="button" class="hc-btn" data-acao="importar">${ui.icone('upload', 'w-3.5 h-3.5')} Restaurar backup</button>
            <input type="file" id="fin-backup-arquivo" accept=".json,application/json" class="sr-only" tabindex="-1">
            ${temExemplo
              ? '<button type="button" class="hc-btn" data-acao="exemplo-remover">Remover dados de exemplo</button>'
              : '<button type="button" class="hc-btn" data-acao="exemplo-carregar">Carregar dados de exemplo</button>'}
            <button type="button" class="hc-btn hc-btn-danger" data-acao="desfazer-importacoes">${ui.icone('lixo', 'w-3.5 h-3.5')} Zerar importações do banco</button>
            <button type="button" class="hc-btn hc-btn-danger" data-acao="apagar-tudo">${ui.icone('lixo', 'w-3.5 h-3.5')} Apagar dados financeiros</button>
          </div>
        </section>
      </div>`;
  }

  /* ------------------------------------------------------------------------
     FORMULÁRIOS (modais)
     ------------------------------------------------------------------------ */
  function escoposPermitidos(atual) {
    return store.escoposPermitidos(ctx.perfil, atual).map((k) => [k, nomePerfil(k)]);
  }

  function abrirFormTransacao(existente, padrao) {
    const perfil = ctx.perfil;
    const novo = !existente;
    const contaInicial = (padrao && padrao.contaId) || contaPadrao();
    const t = existente ? Object.assign({}, existente) : Object.assign({
      tipo: 'despesa', valor: 0, data: dataPadrao(), descricao: '', categoria: '', contaId: contaInicial,
      contaDestinoId: '', entidadeId: '', escopo: escopoPadrao(contaInicial), status: statusPadrao(contaInicial), obs: '',
    }, padrao || {});

    const contas = store.contasLancaveis(perfil).slice();
    [t.contaId, t.contaDestinoId].forEach((id) => {
      const c = id && store.conta(id);
      if (c && !contas.includes(c)) contas.push(c);
    });
    if (!contas.length) { ctx.toast('Cadastre uma conta primeiro.'); abrirFormConta(null); return; }
    const ents = store.entidadesLancaveis(perfil).slice();
    const entAtual = t.entidadeId && store.entidade(t.entidadeId);
    if (entAtual && !ents.includes(entAtual)) ents.push(entAtual);

    // Conta que este perfil não enxerga (compra do casal no cartão pessoal do outro):
    // mantém a conta original travada e o lançamento continua do casal.
    const oculta = (id) => Boolean(id) && !store.conta(id);
    const contaTravada = oculta(t.contaId);
    const destinoTravado = oculta(t.contaDestinoId);
    const opContas = (sel) => (oculta(sel) ? opcao(sel, nomeContaPrivada(t, sel === t.contaDestinoId && sel !== t.contaId), sel) : '')
      + contas.map((c) => opcao(c.id, `${c.nome} · ${nomePerfil(c.dono)}`, sel)).join('');
    const origemTexto = { manual: 'lançamento manual', rapido: 'lançamento rápido', importacao: 'importação de extrato', nfce: 'nota fiscal (QR Code)', recarga: 'recarga automática do vale' }[t.origem] || 'manual';

    const corpo = `
      <form class="space-y-4" novalidate>
        ${ui.segmentado({ nome: 'tipo', valor: t.tipo, cheio: true, rotulo: 'Tipo de lançamento', opcoes: [['despesa', 'Saída'], ['receita', 'Entrada'], ['transferencia', 'Transferência']] })}
        <div class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="hc-label">Valor (R$)</span>
            <input class="hc-field !text-base font-semibold" name="valor" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" value="${t.valor ? util.centavosParaTexto(t.valor) : ''}" data-foco>
          </label>
          <label class="block">
            <span class="hc-label">Data</span>
            <input class="hc-field" type="date" name="data" value="${esc(t.data)}">
          </label>
        </div>
        <label class="block">
          <span class="hc-label">Descrição</span>
          <input class="hc-field" name="descricao" maxlength="140" autocomplete="off" placeholder="Ex.: Supermercado, Salário, Conta de luz" value="${esc(t.descricao)}">
        </label>
        <label class="block" data-so="normal">
          <span class="hc-label">Categoria</span>
          <select class="hc-field" name="categoria">${opcoesCategoria(t.tipo === 'receita' ? 'receita' : 'despesa', t.categoria, true)}</select>
        </label>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label class="block">
            <span class="hc-label" data-rotulo-conta>${t.tipo === 'transferencia' ? 'Sai da conta' : 'Conta'}</span>
            <select class="hc-field" name="contaId"${contaTravada ? ' disabled' : ''}>${opContas(t.contaId)}</select>
          </label>
          <label class="block" data-so="transf">
            <span class="hc-label">Entra na conta</span>
            <select class="hc-field" name="contaDestinoId"${destinoTravado ? ' disabled' : ''}><option value="">Escolha…</option>${opContas(t.contaDestinoId)}</select>
          </label>
          <label class="block" data-so="normal">
            <span class="hc-label">Vincular a</span>
            <select class="hc-field" name="entidadeId">
              <option value="">Nenhuma entidade</option>
              ${ents.map((e) => opcao(e.id, e.nome, t.entidadeId)).join('')}
            </select>
          </label>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <span class="hc-label">Quem vê</span>
            ${ui.segmentado({ nome: 'escopo', valor: t.escopo, cheio: true, rotulo: 'Quem vê', opcoes: (contaTravada || destinoTravado) ? [['casal', 'Casal']] : escoposPermitidos(t.escopo) })}
            ${contaTravada || destinoTravado ? '<p class="text-[11px] text-white/45 mt-1">Compra do casal numa conta privada: a conta não pode ser trocada aqui.</p>' : ''}
          </div>
          <div>
            <span class="hc-label">Status</span>
            ${ui.segmentado({ nome: 'status', valor: t.status, cheio: true, rotulo: 'Status', opcoes: [['pendente', 'Pendente'], ['conciliado', 'Conciliado']] })}
          </div>
        </div>
        <label class="block">
          <span class="hc-label">Observação (opcional)</span>
          <input class="hc-field" name="obs" maxlength="500" autocomplete="off" value="${esc(t.obs || '')}">
        </label>
        ${existente && HC.cofre ? '<div data-docs-transacao></div>' : ''}
        ${existente ? `<p class="text-[11px] text-white/40">Origem: ${origemTexto}${t.criadoEm ? ` · criado em ${util.fmtData(util.isoDe(new Date(t.criadoEm)))}` : ''}</p>` : ''}
        <p class="text-xs text-rose-300 hidden" data-erro role="alert"></p>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>${existente ? `<button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir</button>` : ''}</div>
          <div class="flex gap-2">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-accent">${novo ? 'Lançar' : 'Salvar'}</button>
          </div>
        </div>
      </form>`;

    ui.modal({
      titulo: novo ? 'Novo lançamento' : 'Editar lançamento',
      subtitulo: novo ? 'Entra uma única vez no livro-razão e alimenta os demais módulos.' : '',
      corpo,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        const campo = (nome) => form.elements.namedItem(nome);
        ui.ligarSegmentados(form);
        let categoriaTocada = !novo || Boolean(padrao && padrao.categoria);
        let entidadeTocada = !novo || Boolean(padrao && padrao.entidadeId);

        const sugerirEntidade = () => {
          if (entidadeTocada || campo('tipo').value === 'transferencia') return;
          const e = store.sugerirEntidade(campo('categoria').value, campo('escopo').value);
          campo('entidadeId').value = e ? e.id : '';
        };
        const sugerirCategoria = () => {
          const tipo = campo('tipo').value;
          if (categoriaTocada || tipo === 'transferencia') return;
          const desc = campo('descricao').value.trim();
          if (desc) campo('categoria').value = store.sugerirCategoria(desc, tipo);
          sugerirEntidade();
        };
        const aplicarTipo = () => {
          const tipo = campo('tipo').value;
          form.querySelectorAll('[data-so="normal"]').forEach((el) => el.classList.toggle('hidden', tipo === 'transferencia'));
          form.querySelectorAll('[data-so="transf"]').forEach((el) => el.classList.toggle('hidden', tipo !== 'transferencia'));
          form.querySelector('[data-rotulo-conta]').textContent = tipo === 'transferencia' ? 'Sai da conta' : 'Conta';
          if (tipo === 'transferencia') return;
          const atual = campo('categoria').value;
          campo('categoria').innerHTML = opcoesCategoria(tipo, atual, true);
          if (!store.categoriaDoTipo(atual, tipo)) categoriaTocada = false;
          sugerirCategoria();
        };

        campo('tipo').addEventListener('change', aplicarTipo);
        campo('descricao').addEventListener('input', sugerirCategoria);
        campo('categoria').addEventListener('change', () => { categoriaTocada = true; sugerirEntidade(); });
        campo('entidadeId').addEventListener('change', () => { entidadeTocada = true; });
        campo('escopo').addEventListener('change', sugerirEntidade);
        campo('contaId').addEventListener('change', () => {
          if (!novo) return;
          ui.definirSegmentado(form, 'status', statusPadrao(campo('contaId').value));
          ui.definirSegmentado(form, 'escopo', escopoPadrao(campo('contaId').value));
        });
        aplicarTipo();

        // Comprovantes no Cofre ligados a este lançamento
        const areaDocs = form.querySelector('[data-docs-transacao]');
        if (areaDocs) {
          const desenharDocs = () => {
            const docs = store.documentosDaTransacao(t.id).filter((d) => store.podeVer(d.escopo, perfil));
            areaDocs.innerHTML = `
              <span class="hc-label">Comprovantes no Cofre</span>
              <div class="flex flex-wrap items-center gap-1.5">
                ${docs.map((d) => `<button type="button" class="hc-chip hover:border-white/30" data-doc="${esc(d.id)}" title="Abrir no Cofre">${ui.icone('clipe', 'w-3 h-3')} ${esc(d.titulo)}</button>`).join('')}
                <button type="button" class="hc-btn hc-btn-sm" data-anexar>${ui.icone('mais', 'w-3 h-3')} Anexar documento</button>
              </div>`;
          };
          const aposCofre = () => { desenharDocs(); atualizarLista(); };
          areaDocs.addEventListener('click', (ev) => {
            const chip = ev.target.closest('[data-doc]');
            if (chip) { HC.cofre.editarDocumento(ctx, chip.dataset.doc, aposCofre); return; }
            if (ev.target.closest('[data-anexar]')) {
              HC.cofre.novoDocumento(ctx, {
                transacaoId: t.id, entidadeId: t.entidadeId || '', escopo: t.escopo,
                titulo: t.descricao, emissao: t.data, valor: t.valor,
                // Anexado a um gasto é comprovante, a não ser que o nome diga outra coisa (ex.: "Seguro auto" → apólice)
                tipo: store.sugerirTipoDocumento(t.descricao) === 'outros' ? 'comprovante' : store.sugerirTipoDocumento(t.descricao),
              }, aposCofre);
            }
          });
          desenharDocs();
        }

        form.querySelector('[data-cancelar]').addEventListener('click', fechar);
        const btnExcluir = form.querySelector('[data-excluir]');
        if (btnExcluir) {
          btnExcluir.addEventListener('click', async () => {
            const ok = await ui.confirmar({ titulo: 'Excluir lançamento?', mensagem: `"${t.descricao}" sai do livro-razão e dos módulos que o usam.`, rotulo: 'Excluir', perigo: true });
            if (!ok) return;
            store.removerTransacao(t.id);
            fechar();
            render(false);
            ctx.toast('Lançamento excluído.');
          });
        }

        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const erro = form.querySelector('[data-erro]');
          const falha = (msg, el) => {
            erro.textContent = msg;
            erro.classList.remove('hidden');
            if (el) el.focus();
          };
          const tipo = campo('tipo').value;
          const valor = util.lerValor(campo('valor').value);
          if (!valor || valor <= 0) return falha('Informe um valor maior que zero.', campo('valor'));
          if (!util.validaISO(campo('data').value)) return falha('Informe uma data válida.', campo('data'));
          if (!campo('contaId').value) return falha('Escolha a conta.', campo('contaId'));
          if (tipo === 'transferencia') {
            if (!campo('contaDestinoId').value) return falha('Escolha a conta de destino.', campo('contaDestinoId'));
            if (campo('contaDestinoId').value === campo('contaId').value) return falha('Origem e destino precisam ser contas diferentes.', campo('contaDestinoId'));
          }
          const categoria = tipo === 'transferencia' ? null : campo('categoria').value;
          const descDigitada = campo('descricao').value.trim();
          const descricao = descDigitada || (tipo === 'transferencia' ? 'Transferência entre contas' : store.nomeCategoria(categoria));
          const salvo = store.salvarTransacao(Object.assign({}, existente || {}, {
            tipo, valor, data: campo('data').value, descricao, categoria,
            contaId: campo('contaId').value, contaDestinoId: campo('contaDestinoId').value || null,
            entidadeId: tipo === 'transferencia' ? null : (campo('entidadeId').value || null),
            escopo: campo('escopo').value, status: campo('status').value, obs: campo('obs').value,
            autor: existente ? existente.autor : perfil, origem: existente ? existente.origem : 'manual',
          }));
          if (categoria && descDigitada && categoriaTocada) store.aprender(descDigitada, categoria);
          estado.ultimaConta[perfil] = salvo.contaId;
          estado.destaque = salvo.id;
          if (novo) estado.mes = util.mesDe(salvo.data);
          fechar();
          render(false);
          ctx.toast(novo ? toastValor(`Lançado: ${salvo.descricao}`, salvo.valor) : 'Lançamento atualizado.');
        });
      },
    });
  }

  /** Conjuntos prontos de feriados locais (estaduais + municipais). */
  const FERIADOS_PRONTOS = {
    'ce-fortaleza': {
      regiao: 'Ceará · Fortaleza',
      locais: [
        { data: '03-19', nome: 'São José (Fortaleza)' },
        { data: '03-25', nome: 'Data Magna do Ceará' },
        { data: '08-15', nome: 'Nossa Senhora da Assunção (Fortaleza)' },
      ],
    },
    'ce-estado': {
      regiao: 'Ceará',
      locais: [{ data: '03-25', nome: 'Data Magna do Ceará' }],
    },
  };

  /** Feriados locais da família (valem para a recarga por dia útil dos vales). */
  function abrirFeriados(aoSalvar) {
    const atual = store.configFeriados();
    const cfg = { locais: atual.locais.map((x) => Object.assign({}, x)), carnaval: atual.carnaval, corpus: atual.corpus, regiao: atual.regiao || '' };
    const ano = Number(util.hoje().slice(0, 4));
    const fmt = (data) => {
      const [a, b, c] = data.split('-');
      return c ? `${c}/${b}/${a}` : `${b}/${a}`; // MM-DD → DD/MM
    };
    const corpo = `
      <div class="space-y-4" data-feriados>
        <label class="block">
          <span class="hc-label">Usar um conjunto pronto</span>
          <select class="hc-field" data-pronto>
            <option value="">Escolha…</option>
            <option value="ce-fortaleza">Ceará · Fortaleza (19/03, 25/03, 15/08)</option>
            <option value="ce-estado">Ceará · outras cidades (25/03)</option>
            <option value="limpar">Só os nacionais</option>
          </select>
        </label>
        <div>
          <span class="hc-label">Feriados locais (todo ano)</span>
          <div class="rounded-xl border border-white/[0.08] divide-y divide-white/[0.05]" data-lista></div>
        </div>
        <div class="grid grid-cols-[1fr_2fr_auto] gap-2 items-end">
          <label class="block"><span class="hc-label">Data</span><input class="hc-field !py-1.5" type="date" data-nova-data></label>
          <label class="block"><span class="hc-label">Nome</span><input class="hc-field !py-1.5" maxlength="60" placeholder="Ex.: Aniversário da cidade" data-novo-nome></label>
          <button type="button" class="hc-btn" data-adicionar>${ui.icone('mais')} Pôr</button>
        </div>
        <label class="flex items-center gap-2 cursor-pointer text-[13px] text-white/85">
          <input type="checkbox" class="hc-check" data-carnaval${cfg.carnaval ? ' checked' : ''}> Carnaval (segunda e terça) <span class="text-white/45 text-[11px]">· ponto facultativo</span>
        </label>
        <label class="flex items-center gap-2 cursor-pointer text-[13px] text-white/85">
          <input type="checkbox" class="hc-check" data-corpus${cfg.corpus ? ' checked' : ''}> Corpus Christi <span class="text-white/45 text-[11px]">· ponto facultativo</span>
        </label>
        <p class="text-[11px] text-white/45 leading-relaxed">Os nacionais já contam sempre (inclusive a Sexta-feira Santa). Marque Carnaval e Corpus Christi se a empresa não trabalha nesses dias. Vale para a família toda.</p>
        <div class="flex justify-end gap-2 pt-1">
          <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
          <button type="button" class="hc-btn hc-btn-accent" data-salvar>Salvar feriados</button>
        </div>
      </div>`;
    ui.modal({
      titulo: 'Feriados locais',
      subtitulo: `Usados para contar os dias úteis da recarga do vale (${ano}).`,
      corpo,
      largura: 'max-w-lg',
      aoMontar: (painel, fechar) => {
        const raizF = painel.querySelector('[data-feriados]');
        const lista = raizF.querySelector('[data-lista]');
        const desenhar = () => {
          lista.innerHTML = cfg.locais.length
            ? cfg.locais.map((f, i) => `
                <div class="flex items-center gap-3 px-3 py-1.5 text-[13px]">
                  <span class="text-white/60 w-12 shrink-0">${esc(fmt(f.data))}</span>
                  <span class="flex-1 min-w-0 text-white/90 truncate">${esc(f.nome)}</span>
                  <button type="button" class="hc-icon-btn" data-tirar="${i}" aria-label="Tirar ${esc(f.nome)}">${ui.icone('x', 'w-3.5 h-3.5')}</button>
                </div>`).join('')
            : '<p class="px-3 py-2.5 text-[12px] text-white/45">Nenhum feriado local — só os nacionais.</p>';
        };
        desenhar();
        raizF.querySelector('[data-pronto]').addEventListener('change', (e) => {
          const v = e.target.value;
          if (v === 'limpar') { cfg.locais = []; cfg.regiao = ''; }
          else if (FERIADOS_PRONTOS[v]) { cfg.locais = FERIADOS_PRONTOS[v].locais.map((x) => Object.assign({}, x)); cfg.regiao = FERIADOS_PRONTOS[v].regiao; }
          desenhar();
        });
        lista.addEventListener('click', (e) => {
          const b = e.target.closest('[data-tirar]');
          if (!b) return;
          cfg.locais.splice(Number(b.dataset.tirar), 1);
          desenhar();
        });
        raizF.querySelector('[data-adicionar]').addEventListener('click', () => {
          const data = raizF.querySelector('[data-nova-data]').value;
          const nome = raizF.querySelector('[data-novo-nome]').value.trim();
          if (!util.validaISO(data)) { ctx.toast('Escolha a data do feriado.'); return; }
          const md = data.slice(5);
          if (!cfg.locais.some((x) => x.data === md)) cfg.locais.push({ data: md, nome: nome || 'Feriado local' });
          cfg.locais.sort((a, b) => a.data.localeCompare(b.data));
          raizF.querySelector('[data-nova-data]').value = '';
          raizF.querySelector('[data-novo-nome]').value = '';
          desenhar();
        });
        raizF.querySelector('[data-cancelar]').addEventListener('click', fechar);
        raizF.querySelector('[data-salvar]').addEventListener('click', () => {
          cfg.carnaval = raizF.querySelector('[data-carnaval]').checked;
          cfg.corpus = raizF.querySelector('[data-corpus]').checked;
          store.salvarFeriados(cfg);
          fechar();
          ctx.toast('Feriados salvos.');
          if (aoSalvar) aoSalvar();
        });
      },
    });
  }

  /** Toque na conta: saldo, importar extrato/fatura, ver lançamentos e editar. */
  function abrirConta(c) {
    const saldo = store.saldoConta(c.id);
    const cartao = c.tipo === 'cartao';
    const pend = store.transacoes().filter((t) => t.status === 'pendente' && (t.contaId === c.id || t.contaDestinoId === c.id) && store.podeVer(t.escopo, ctx.perfil)).length;
    const ultimaImport = store.transacoes().filter((t) => t.contaId === c.id && t.origem === 'importacao').map((t) => t.dataCompra || t.data).sort().pop();
    const corpo = `
      <div class="space-y-4">
        <div class="grid grid-cols-2 gap-3">
          <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
            <div class="text-[11px] text-white/55">${cartao ? 'Em aberto' : 'Saldo'}</div>
            <div class="text-lg font-bold hc-money ${!cartao && saldo < 0 ? 'text-rose-300' : 'text-white'}">${cartao ? brl(Math.max(0, -saldo)) : `${saldo < 0 ? '−' : ''}${brl(Math.abs(saldo))}`}</div>
          </div>
          <div class="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08]">
            <div class="text-[11px] text-white/55">Pendentes</div>
            <div class="text-lg font-bold ${pend ? 'text-amber-200' : 'text-white'}">${pend}</div>
          </div>
        </div>
        <form class="space-y-3" data-importar novalidate>
          <input type="hidden" name="conta" value="${esc(c.id)}">
          <div>
            <div class="text-sm font-semibold text-white">Importar ${cartao ? 'fatura' : 'extrato'}</div>
            <div class="text-[11px] text-white/50">OFX, CSV ou PDF${pdfDisponivel() ? ' (PDF lido por IA)' : ''}. Você revisa antes de gravar; importar de novo não duplica.${ultimaImport ? ` Último lançamento importado: ${util.fmtData(ultimaImport)}.` : ''}</div>
          </div>
          <label class="hc-dropzone" data-dropzone>
            <input type="file" name="arquivo" accept=".ofx,.qfx,.csv,.txt,.pdf,application/pdf" class="sr-only">
            <span class="hc-accent-text">${ui.icone('upload', 'w-6 h-6')}</span>
            <span class="text-sm font-semibold text-white max-w-full truncate px-2" data-nome-arquivo>Escolher arquivo</span>
          </label>
          <div class="hc-carregando hidden" data-carregando role="status" aria-live="polite">
            <span class="hc-spinner" aria-hidden="true"></span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-semibold text-white" data-carregando-msg>Abrindo o arquivo…</span>
              <span class="block text-[11px] text-white/55" data-carregando-sub></span>
              <span class="hc-barra-ind mt-2" aria-hidden="true"><span></span></span>
            </span>
          </div>
          <details>
            <summary class="text-xs text-white/60 cursor-pointer select-none">Ou cole o conteúdo do CSV</summary>
            <textarea name="colar" rows="4" class="hc-field hc-mono mt-2" placeholder="data;descrição;valor&#10;05/11/2026;SUPERMERCADO X;-236,40"></textarea>
            <button type="submit" class="hc-btn hc-btn-sm mt-2">Simular</button>
          </details>
        </form>
        <div class="flex flex-wrap justify-between gap-2 pt-1">
          <div class="flex flex-wrap gap-2">
            <button type="button" class="hc-btn hc-btn-sm" data-ver>${ui.icone('recibo', 'w-3.5 h-3.5')} Lançamentos</button>
            ${cartao ? `<button type="button" class="hc-btn hc-btn-sm" data-parcelas>${ui.icone('cartao', 'w-3.5 h-3.5')} Parcelas</button>` : ''}
          </div>
          <button type="button" class="hc-btn hc-btn-sm" data-editar>${ui.icone('nota', 'w-3.5 h-3.5')} Editar conta</button>
        </div>
      </div>`;
    ui.modal({
      titulo: c.nome,
      subtitulo: `${tipoContaNome(c.tipo)} · ${nomePerfil(c.dono)}`,
      largura: 'max-w-md',
      corpo,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('[data-importar]');
        // Tela de carregamento: o PDF vai para a IA e pode levar alguns segundos (às vezes quase 1 minuto)
        const caixa = form.querySelector('[data-carregando]');
        let relogio = null;
        const carregando = (ligar, pdf) => {
          clearInterval(relogio);
          caixa.classList.toggle('hidden', !ligar);
          form.querySelector('[data-dropzone]').classList.toggle('hidden', ligar);
          form.querySelectorAll('button, textarea, input').forEach((el) => { el.disabled = ligar; });
          if (!ligar) return;
          const inicio = Date.now();
          const etapas = pdf
            ? [[0, 'Enviando o PDF…'], [3, 'A IA está lendo a fatura…'], [20, 'Ainda lendo — faturas grandes demoram mais…'], [45, 'Quase lá: organizando os lançamentos…']]
            : [[0, 'Lendo o arquivo…'], [1, 'Conferindo com os lançamentos…']];
          const tick = () => {
            const seg = Math.round((Date.now() - inicio) / 1000);
            const etapa = etapas.filter(([t]) => seg >= t).pop();
            form.querySelector('[data-carregando-msg]').textContent = etapa[1];
            form.querySelector('[data-carregando-sub]').textContent = pdf ? `${seg}s · costuma levar de 10 a 40 segundos. Pode deixar esta tela aberta.` : `${seg}s`;
          };
          tick();
          relogio = setInterval(tick, 1000);
        };
        const simular = async () => {
          const arq = form.elements.namedItem('arquivo').files[0];
          carregando(true, Boolean(arq && (/\.pdf$/i.test(arq.name) || arq.type === 'application/pdf')));
          try {
            await analisarExtrato(form);
          } finally {
            carregando(false);
          }
          if (estado.conc) { fechar(); ctx.toast('Pronto! Confira a simulação antes de aplicar.'); }
        };
        form.addEventListener('submit', (e) => { e.preventDefault(); simular(); });
        const arquivo = form.elements.namedItem('arquivo');
        arquivo.addEventListener('change', () => {
          form.querySelector('[data-nome-arquivo]').textContent = arquivo.files[0] ? arquivo.files[0].name : 'Escolher arquivo';
          if (arquivo.files[0]) simular();
        });
        const zona = form.querySelector('[data-dropzone]');
        ['dragenter', 'dragover'].forEach((tipo) => zona.addEventListener(tipo, (e) => { e.preventDefault(); zona.classList.add('is-over'); }));
        ['dragleave', 'drop'].forEach((tipo) => zona.addEventListener(tipo, () => zona.classList.remove('is-over')));
        zona.addEventListener('drop', (e) => {
          e.preventDefault();
          if (e.dataTransfer && e.dataTransfer.files.length) { arquivo.files = e.dataTransfer.files; arquivo.dispatchEvent(new Event('change')); }
        });
        painel.querySelector('[data-ver]').addEventListener('click', () => {
          fechar();
          estado.aba = 'lancamentos';
          estado.filtro = Object.assign(filtroVazio(), { conta: c.id });
          render(false);
          ctx.viewport.scrollTop = 0;
        });
        const btnParc = painel.querySelector('[data-parcelas]');
        if (btnParc) btnParc.addEventListener('click', () => { fechar(); estado.aba = 'cartoes'; estado.cartao = c.id; render(false); ctx.viewport.scrollTop = 0; });
        painel.querySelector('[data-editar]').addEventListener('click', () => { fechar(); abrirFormConta(store.conta(c.id) || c); });
      },
    });
  }

  function abrirFormConta(existente) {
    const c = existente ? Object.assign({}, existente) : { nome: '', tipo: 'corrente', dono: ctx.perfil, saldoInicial: 0 };
    const uso = existente ? store.usoConta(existente.id) : 0;
    const saldoTexto = c.saldoInicial ? `${c.saldoInicial < 0 ? '-' : ''}${util.centavosParaTexto(Math.abs(c.saldoInicial))}` : '';
    const rec = Object.assign({ modo: 'nao', valor: 0, fixo: 0, dia: 1, sabado: false, antecipado: false, ultimoMes: null }, c.recarga || {});
    const corpo = `
      <form class="space-y-4" novalidate>
        <label class="block">
          <span class="hc-label">Nome</span>
          <input class="hc-field" name="nome" maxlength="60" autocomplete="off" placeholder="Ex.: Nubank Casal, Itaú, Carteira" value="${esc(c.nome)}" data-foco>
        </label>
        <label class="block">
          <span class="hc-label">Tipo</span>
          <select class="hc-field" name="tipo">${HC.TIPOS_CONTA.map((t) => opcao(t.id, t.nome, c.tipo)).join('')}</select>
        </label>
        <div>
          <span class="hc-label">De quem é</span>
          ${ui.segmentado({ nome: 'dono', valor: c.dono, cheio: true, rotulo: 'Dono da conta', opcoes: escoposPermitidos(c.dono) })}
        </div>
        <label class="block">
          <span class="hc-label">Saldo inicial (R$)</span>
          <input class="hc-field" name="saldo" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" value="${esc(saldoTexto)}">
          <span class="block text-[11px] text-white/45 mt-1.5">Saldo no dia em que você começou a usar o Home Center. Para cartão, deixe 0 (ou informe a fatura em aberto como negativo).</span>
        </label>
        <label class="block" data-so-cartao>
          <span class="hc-label">Dia do vencimento da fatura</span>
          <input class="hc-field" name="vencDia" type="number" min="1" max="31" inputmode="numeric" placeholder="Ex.: 10" value="${c.vencDia ? esc(c.vencDia) : ''}">
          <span class="block text-[11px] text-white/45 mt-1.5">Aparece no calendário da Visão geral e entra na previsão do mês.</span>
        </label>
        <fieldset class="space-y-3 p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.08]" data-so-vale>
          <legend class="hc-label px-1">Recarga mensal do vale</legend>
          ${ui.segmentado({ nome: 'recModo', valor: rec.modo, cheio: true, rotulo: 'Recarga mensal', opcoes: [['nao', 'Não'], ['fixo', 'Fixo'], ['diario', 'Por dia'], ['misto', 'Fixo + dia']] })}
          <div class="grid grid-cols-2 gap-3" data-rec-campos>
            <label class="col-span-2 block" data-rec-fixo>
              <span class="hc-label">Parte fixa por mês (R$)</span>
              <input class="hc-field" name="recFixo" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" value="${rec.fixo ? util.centavosParaTexto(rec.fixo) : ''}">
            </label>
            <label class="block">
              <span class="hc-label" data-rec-rotulo>${rec.modo === 'fixo' ? 'Valor por mês (R$)' : 'Valor por dia (R$)'}</span>
              <input class="hc-field" name="recValor" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" value="${rec.valor ? util.centavosParaTexto(rec.valor) : ''}">
            </label>
            <label class="block">
              <span class="hc-label" data-rec-dia-rotulo>${rec.antecipado ? 'Dia que cai (mês anterior)' : 'Dia do crédito'}</span>
              <input class="hc-field" name="recDia" type="number" min="1" max="31" inputmode="numeric" value="${esc(rec.dia)}">
            </label>
            <label class="col-span-2 block" data-rec-diario>
              <span class="hc-label">Dias que contam</span>
              <select class="hc-field" name="recSabado">${opcao('0', 'Segunda a sexta', rec.sabado ? '1' : '0')}${opcao('1', 'Segunda a sábado', rec.sabado ? '1' : '0')}</select>
            </label>
            <label class="col-span-2 flex items-start gap-2 text-[12.5px] text-white/80 cursor-pointer">
              <input type="checkbox" class="hc-check mt-0.5" name="recAntecipado"${rec.antecipado ? ' checked' : ''}>
              <span>O crédito cai no mês anterior <span class="text-white/45">(ex.: crédito em 30/11 que é o vale de dezembro)</span></span>
            </label>
            <div class="col-span-2 space-y-2" data-rec-agora></div>
          </div>
          <p class="text-[11px] text-white/55 leading-relaxed" data-rec-previa></p>
          <div class="flex flex-wrap items-center justify-between gap-2" data-rec-feriados>
            <span class="text-[11px] text-white/50" data-rec-feriados-texto></span>
            <button type="button" class="hc-btn hc-btn-sm" data-ajustar-feriados>${ui.icone('calendario', 'w-3.5 h-3.5')} Ajustar feriados</button>
          </div>
        </fieldset>
        <p class="text-xs text-rose-300 hidden" data-erro role="alert"></p>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>${existente ? `<button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir</button>` : ''}</div>
          <div class="flex gap-2">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-accent">${existente ? 'Salvar' : 'Criar conta'}</button>
          </div>
        </div>
      </form>`;

    ui.modal({
      titulo: existente ? 'Editar conta' : 'Nova conta',
      subtitulo: existente ? (uso ? `${plural(uso, 'lançamento usa', 'lançamentos usam')} esta conta.` : '') : 'Conta corrente, cartão, poupança, carteira ou vale.',
      largura: 'max-w-md',
      corpo,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        ui.ligarSegmentados(form);
        form.querySelector('[data-cancelar]').addEventListener('click', fechar);
        const campo = (n) => form.elements.namedItem(n);
        const mesAtual = util.mesAtual();
        
        const lerRecarga = () => ({
          modo: campo('recModo').value,
          valor: util.lerValor(campo('recValor').value) || 0,
          fixo: util.lerValor(campo('recFixo').value) || 0,
          dia: Math.min(31, Math.max(1, Number(campo('recDia').value) || 1)),
          sabado: campo('recSabado').value === '1',
          antecipado: campo('recAntecipado').checked,
        });
        // Meses de referência cujo crédito já caiu e que ainda não têm lançamento (um checkbox para cada)
        const pendentes = (r) => store.recargasDevidas(r).filter((ref) => !(existente && store.recargaLancada(existente.id, ref)));
        const desmarcados = new Set();
        const marcados = (r) => pendentes(r).filter((ref) => !desmarcados.has(ref));
        const atualizarVale = () => {
          const ehVale = campo('tipo').value === 'beneficio';
          form.querySelector('[data-so-vale]').classList.toggle('hidden', !ehVale);
          form.querySelector('[data-so-cartao]').classList.toggle('hidden', campo('tipo').value !== 'cartao');
          const r = lerRecarga();
          form.querySelector('[data-rec-campos]').classList.toggle('hidden', r.modo === 'nao');
          const porDia = r.modo === 'diario' || r.modo === 'misto';
          form.querySelector('[data-rec-diario]').classList.toggle('hidden', !porDia);
          form.querySelector('[data-rec-fixo]').classList.toggle('hidden', r.modo !== 'misto');
          form.querySelector('[data-rec-rotulo]').textContent = porDia ? 'Valor por dia (R$)' : 'Valor por mês (R$)';
          // Só pergunta se o crédito de algum mês já caiu e ainda não foi lançado
          form.querySelector('[data-rec-dia-rotulo]').textContent = r.antecipado ? 'Dia que cai (mês anterior)' : 'Dia do crédito';
          const caixa = form.querySelector('[data-rec-agora]');
          caixa.innerHTML = pendentes(r).map((ref) => `
            <label class="flex items-start gap-2 text-[12.5px] text-white/80 cursor-pointer">
              <input type="checkbox" class="hc-check mt-0.5" data-rec-lancar="${ref}"${desmarcados.has(ref) ? '' : ' checked'}>
              <span>Lançar a recarga de ${esc(util.nomeMes(ref))} <span class="text-white/45">(crédito em ${util.fmtData(store.dataCreditoRecarga(r, ref))}; desmarque se ela já está no saldo inicial)</span></span>
            </label>`).join('');
          const previa = form.querySelector('[data-rec-previa]');
          if (r.modo === 'nao' || (!r.valor && !(r.modo === 'misto' && r.fixo))) { previa.textContent = r.modo === 'nao' ? 'Sem recarga automática: lance os créditos à mão ou pela conciliação.' : ''; return; }
          const base = mesAtual;
          const linhas = [0, 1].map((k) => {
            const mes = util.addMeses(base, k);
            if (r.modo === 'fixo') return `${util.nomeMes(mes)}: ${brl(r.valor)}`;
            const dias = util.diasUteis(mes, r.sabado, store.feriados(Number(mes.slice(0, 4))));
            if (r.modo === 'misto') return `${util.nomeMes(mes)}: ${brl(r.fixo)} + ${dias} dias úteis × ${brl(r.valor)} = ${brl(r.fixo + dias * r.valor)}`;
            return `${util.nomeMes(mes)}: ${dias} dias úteis × ${brl(r.valor)} = ${brl(dias * r.valor)}`;
          });
          previa.innerHTML = `${linhas.map(esc).join('<br>')}<br><span class="text-white/40">${r.antecipado ? `Entra sozinha no dia ${r.dia} do mês anterior (o vale de ${util.nomeMes(base).split(' ')[0].toLowerCase()} cai em ${util.fmtData(store.dataCreditoRecarga(r, base))}) e conta no mês de referência` : `Entra sozinha no dia ${r.dia} de cada mês`}${porDia ? ', já sem os feriados' : ''}. O extrato do vale corrige o valor.</span>`;
        };
        const atualizarTextoFeriados = () => {
          const cfg = store.configFeriados();
          const extras = [cfg.locais.length ? plural(cfg.locais.length, 'local', 'locais') : '', cfg.carnaval ? 'Carnaval' : '', cfg.corpus ? 'Corpus Christi' : ''].filter(Boolean);
          form.querySelector('[data-rec-feriados-texto]').textContent = `Feriados: nacionais${extras.length ? ` + ${extras.join(' + ')}` : ' (sem os locais)'}${cfg.regiao ? ` · ${cfg.regiao}` : ''}`;
          form.querySelector('[data-rec-feriados]').classList.toggle('hidden', !['diario', 'misto'].includes(campo('recModo').value));
        };
        form.addEventListener('change', atualizarTextoFeriados);
        form.querySelector('[data-ajustar-feriados]').addEventListener('click', () => abrirFeriados(() => { atualizarTextoFeriados(); atualizarVale(); }));
        atualizarTextoFeriados();
        form.addEventListener('change', (ev) => {
          const ref = ev.target.dataset && ev.target.dataset.recLancar;
          if (ref) { if (ev.target.checked) desmarcados.delete(ref); else desmarcados.add(ref); return; }
          atualizarVale();
        });
        form.addEventListener('input', (ev) => { if (['recValor', 'recFixo', 'recDia'].includes(ev.target.name)) atualizarVale(); });
        atualizarVale();
        const btnExcluir = form.querySelector('[data-excluir]');
        if (btnExcluir) {
          btnExcluir.addEventListener('click', async () => {
            if (uso) { ctx.toast(`Esta conta tem ${plural(uso, 'lançamento', 'lançamentos')}. Exclua ou mova os lançamentos antes.`); return; }
            const ok = await ui.confirmar({ titulo: 'Excluir conta?', mensagem: `"${c.nome}" será removida.`, rotulo: 'Excluir', perigo: true });
            if (!ok) return;
            store.removerConta(c.id);
            fechar();
            render(false);
            ctx.toast('Conta excluída.');
          });
        }
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const nome = form.elements.namedItem('nome').value.trim();
          if (!nome) {
            const erro = form.querySelector('[data-erro]');
            erro.textContent = 'Dê um nome para a conta.';
            erro.classList.remove('hidden');
            form.elements.namedItem('nome').focus();
            return;
          }
          const r = lerRecarga();
          let recarga = null;
          let lancarAgora = [];
          if (campo('tipo').value === 'beneficio' && r.modo !== 'nao') {
            if (!r.valor && !(r.modo === 'misto' && r.fixo)) {
              const erro = form.querySelector('[data-erro]');
              erro.textContent = 'Informe o valor da recarga (ou escolha "Não lançar").';
              erro.classList.remove('hidden');
              campo('recValor').focus();
              return;
            }
            // Os meses cujo crédito já caiu ficam resolvidos aqui (lançados os marcados); os próximos entram sozinhos
            const devidas = store.recargasDevidas(r);
            const ultimoMes = devidas.length ? devidas[devidas.length - 1] : (rec.ultimoMes && rec.ultimoMes < mesAtual ? rec.ultimoMes : null);
            recarga = Object.assign({}, r, { ultimoMes });
            lancarAgora = marcados(r);
          }
          const salva = store.salvarConta(Object.assign({}, existente || {}, {
            nome,
            tipo: form.elements.namedItem('tipo').value,
            dono: form.elements.namedItem('dono').value,
            saldoInicial: util.lerValor(form.elements.namedItem('saldo').value) || 0,
            recarga,
            vencDia: Number(form.elements.namedItem('vencDia').value) || null,
          }));
          let novas = 0;
          store.emLote(() => { lancarAgora.forEach((ref) => { if (store.lancarRecarga(salva, ref)) novas += 1; }); });
          novas += store.gerarRecargas();
          if (!existente) estado.ultimaConta[ctx.perfil] = salva.id;
          fechar();
          render(false);
          ctx.toast(`${existente ? 'Conta atualizada.' : `Conta "${salva.nome}" criada.`}${novas ? ` Recarga lançada (${plural(novas, 'lançamento', 'lançamentos')}).` : ''}`);
        });
      },
    });
  }

  function abrirFormEntidade(existente) {
    const e = existente ? Object.assign({}, existente) : { nome: '', tipo: 'casa', escopo: 'casal' };
    const corpo = `
      <form class="space-y-4" novalidate>
        <label class="block">
          <span class="hc-label">Nome</span>
          <input class="hc-field" name="nome" maxlength="60" autocomplete="off" placeholder="Ex.: Apartamento, SUV, Thor, Viagem 2027" value="${esc(e.nome)}" data-foco>
        </label>
        <label class="block">
          <span class="hc-label">Tipo</span>
          <select class="hc-field" name="tipo">${HC.TIPOS_ENTIDADE.map((t) => opcao(t.id, t.nome, e.tipo)).join('')}</select>
        </label>
        <div>
          <span class="hc-label">Quem vê</span>
          ${ui.segmentado({ nome: 'escopo', valor: e.escopo, cheio: true, rotulo: 'Quem vê', opcoes: escoposPermitidos(e.escopo) })}
        </div>
        <p class="text-[11px] text-white/45 leading-relaxed">Quando existe só uma entidade de um tipo, os gastos combinam sozinhos: combustível e revisão → veículo; ração e veterinário → pet; energia, condomínio e reformas → casa.</p>
        <p class="text-xs text-rose-300 hidden" data-erro role="alert"></p>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>${existente ? `<button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir</button>` : ''}</div>
          <div class="flex gap-2">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-accent">${existente ? 'Salvar' : 'Criar entidade'}</button>
          </div>
        </div>
      </form>`;

    ui.modal({
      titulo: existente ? 'Editar entidade' : 'Nova entidade',
      subtitulo: 'Ativos e dependentes do casal: imóvel, veículo, pet, pessoa, projeto ou caixinha.',
      largura: 'max-w-md',
      corpo,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        ui.ligarSegmentados(form);
        form.querySelector('[data-cancelar]').addEventListener('click', fechar);
        const btnExcluir = form.querySelector('[data-excluir]');
        if (btnExcluir) {
          btnExcluir.addEventListener('click', async () => {
            const ok = await ui.confirmar({ titulo: 'Excluir entidade?', mensagem: `"${e.nome}" será removida e os lançamentos vinculados ficarão sem vínculo (nenhum valor é apagado).`, rotulo: 'Excluir', perigo: true });
            if (!ok) return;
            store.removerEntidade(e.id);
            fechar();
            render(false);
            ctx.toast('Entidade excluída.');
          });
        }
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const nome = form.elements.namedItem('nome').value.trim();
          if (!nome) {
            const erro = form.querySelector('[data-erro]');
            erro.textContent = 'Dê um nome para a entidade.';
            erro.classList.remove('hidden');
            form.elements.namedItem('nome').focus();
            return;
          }
          store.salvarEntidade(Object.assign({}, existente || {}, {
            nome,
            tipo: form.elements.namedItem('tipo').value,
            escopo: form.elements.namedItem('escopo').value,
          }));
          fechar();
          render(false);
          ctx.toast(existente ? 'Entidade atualizada.' : `Entidade "${nome}" criada.`);
        });
      },
    });
  }

  /* ------------------------------------------------------------------------
     EVENTOS (delegação no elemento raiz do módulo)
     ------------------------------------------------------------------------ */
  function ligarEventos() {
    raiz.addEventListener('click', aoClicar);
    raiz.addEventListener('change', aoMudar);
    raiz.addEventListener('input', aoDigitar);
    raiz.addEventListener('submit', aoEnviar);

    // Arrastar e soltar o extrato na área de upload
    const zona = raiz.querySelector('[data-dropzone]');
    if (zona) {
      ['dragenter', 'dragover'].forEach((tipo) => zona.addEventListener(tipo, (e) => { e.preventDefault(); zona.classList.add('is-over'); }));
      ['dragleave', 'drop'].forEach((tipo) => zona.addEventListener(tipo, () => zona.classList.remove('is-over')));
      zona.addEventListener('drop', (e) => {
        e.preventDefault();
        const input = zona.querySelector('input[type="file"]');
        if (input && e.dataTransfer && e.dataTransfer.files.length) {
          input.files = e.dataTransfer.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    }

    raiz.querySelectorAll('[data-grafico]').forEach((grafico) => {
      const tip = grafico.querySelector('.hc-tip');
      const mostrar = (linha, x, y) => {
        tip.innerHTML = htmlTooltip(linha);
        tip.hidden = false;
        const area = grafico.getBoundingClientRect();
        let esquerda = x + 14;
        if (esquerda + tip.offsetWidth > area.width) esquerda = x - tip.offsetWidth - 14;
        tip.style.left = `${Math.max(0, esquerda)}px`;
        tip.style.top = `${y + 14}px`;
      };
      grafico.addEventListener('mousemove', (e) => {
        const linha = e.target.closest('.hc-barra-linha');
        if (!linha) { tip.hidden = true; return; }
        const area = grafico.getBoundingClientRect();
        mostrar(linha, e.clientX - area.left, e.clientY - area.top);
      });
      grafico.addEventListener('mouseleave', () => { tip.hidden = true; });
      grafico.addEventListener('focusin', (e) => {
        const linha = e.target.closest('.hc-barra-linha');
        if (linha) mostrar(linha, linha.offsetLeft + 24, linha.offsetTop + linha.offsetHeight - 10);
      });
      grafico.addEventListener('focusout', () => { tip.hidden = true; });
    });
  }

  async function aoClicar(e) {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo || !raiz.contains(alvo)) return;
    const { acao, valor, id } = alvo.dataset;

    switch (acao) {
      case 'aba':
        estado.aba = valor;
        render(false);
        ctx.viewport.scrollTop = 0;
        break;
      case 'mes':
        estado.mes = util.addMeses(estado.mes, Number(valor));
        render(false);
        break;
      case 'mes-atual':
        estado.mes = util.mesAtual();
        render(false);
        break;
      case 'nova-transacao':
        abrirFormTransacao(null);
        break;
      case 'editar': {
        const t = store.transacao(id);
        if (t) abrirFormTransacao(t);
        break;
      }
      case 'alternar-status': {
        const t = store.transacao(id);
        if (!t) break;
        store.salvarTransacao(Object.assign({}, t, { status: t.status === 'pendente' ? 'conciliado' : 'pendente' }));
        if (estado.conc) recalcularConciliacao();
        render(false);
        break;
      }
      case 'filtro-escopo':
        estado.filtro.escopo = valor;
        render(false);
        break;
      case 'limpar-filtros':
        estado.filtro = filtroVazio();
        render(false);
        break;
      case 'filtrar-por':
        estado.filtro = filtroVazio();
        if (alvo.dataset.tipo === 'entidade') estado.filtro.entidade = valor;
        else estado.filtro.categoria = valor;
        estado.aba = 'lancamentos';
        render(false);
        ctx.viewport.scrollTop = 0;
        break;
      case 'nova-conta':
        abrirFormConta(null);
        break;
      case 'editar-conta': {
        const c = store.conta(id);
        if (c) abrirConta(c);
        break;
      }
      case 'mover-caixinhas': {
        const r = moverCaixinhas();
        if (store.atualizarParciaisMetas) store.atualizarParciaisMetas();
        if (ctx.toast) ctx.toast(`${r.n} movimento${r.n > 1 ? 's' : ''} movido${r.n > 1 ? 's' : ''} para ${r.nomes.join(', ')} (aba Investimentos)`);
        render(false);
        break;
      }
      case 'geral-dias': estado.diasGeral = Number(valor) || 14; estado.diaGeral = null; render(false); break;
      case 'geral-banco': estado.bancoGeral = valor && valor !== estado.bancoGeral ? valor : null; render(false); break;
      case 'geral-dia': estado.diaGeral = valor && valor !== estado.diaGeral ? valor : null; render(false); break;
      case 'geral-cat':
        estado.filtro = Object.assign(filtroVazio(), { categoria: valor });
        estado.mes = util.mesAtual();
        estado.aba = 'lancamentos';
        render(false);
        ctx.viewport.scrollTop = 0;
        break;
      case 'geral-venc': {
        const c = store.conta(id);
        if (c) abrirFormConta(c);
        break;
      }
      case 'cartao': {
        // tocar no mesmo cartão volta para todos; a carteira continua aberta
        const novo = valor && valor !== estado.cartao ? valor : 'todos';
        const w = raiz.querySelector('[data-carteira]');
        if (w) {
          w.querySelectorAll('.hc-cw-cartao').forEach((b) => b.classList.toggle('is-sel', b.dataset.valor === novo));
        }
        estado.cartao = novo;
        setTimeout(() => { if (['cartoes', 'geral'].includes(estado.aba)) render(false); }, 380);
        break;
      }
      case 'carteira': {
        // abre/fecha sem redesenhar, para a animação aparecer
        estado.carteiraAberta = !estado.carteiraAberta;
        alternarCarteira(raiz.querySelector('[data-carteira]'), estado.carteiraAberta, estado.cartao);
        break;
      }
      case 'mes-cartao':
        estado.mesCartao = util.addMeses(estado.mesCartao || util.mesAtual(), Number(valor) || 0);
        render(false);
        break;
      case 'ordem-parc':
        estado.ordemParc = valor;
        render(false);
        break;
      case 'parc-curtas':
        estado.parcCurtas = !estado.parcCurtas;
        render(false);
        break;
      case 'ver-fatura':
        abrirDetalheFatura();
        break;
      case 'ver-parc-mes':
        abrirDetalheParcelas(null);
        break;
      case 'ver-mes-parc':
        abrirDetalheParcelas(valor);
        break;
      case 'ver-falta':
        abrirDetalheFalta();
        break;
      case 'nova-entidade':
        abrirFormEntidade(null);
        break;
      case 'editar-entidade': {
        const en = store.entidade(id);
        if (en) abrirFormEntidade(en);
        break;
      }
      case 'exemplo-carregar':
        store.carregarExemplo({ perfil1: ctx.nomePerfil('perfil1'), perfil2: ctx.nomePerfil('perfil2') });
        estado.mes = util.mesAtual();
        estado.aba = 'lancamentos';
        render(false);
        ctx.toast('Dados de exemplo carregados — remova quando quiser em Contas e cadastros.');
        break;
      case 'exemplo-remover': {
        const ok = await ui.confirmar({ titulo: 'Remover dados de exemplo?', mensagem: 'Os lançamentos, contas e entidades de exemplo saem. O que você cadastrou continua (contas de exemplo que você usou são mantidas).', rotulo: 'Remover' });
        if (!ok) return;
        const n = store.removerExemplo();
        render(false);
        ctx.toast(`${plural(n, 'lançamento de exemplo removido', 'lançamentos de exemplo removidos')}.`);
        break;
      }
      case 'exportar':
        ui.baixarArquivo(`home-center-backup-${util.hoje()}.json`, JSON.stringify(store.exportar(), null, 2), 'application/json');
        ctx.toast('Backup exportado.');
        break;
      case 'importar': {
        const input = raiz.querySelector('#fin-backup-arquivo');
        if (input) input.click();
        break;
      }
      case 'desfazer-importacoes':
        abrirDesfazerImportacoes();
        break;
      case 'apagar-tudo': {
        const ok = await ui.confirmar({ titulo: 'Apagar todos os dados financeiros?', mensagem: store.slotSessao ? 'Contas, entidades e lançamentos que você vê (os seus e os do casal) serão apagados da nuvem — o que é do casal some para os dois. Exporte um backup antes se quiser guardar. Não há como desfazer.' : 'Contas, entidades e lançamentos deste navegador serão apagados. Exporte um backup antes se quiser guardar. Não há como desfazer.', rotulo: 'Apagar tudo', perigo: true });
        if (!ok) return;
        store.apagarTudo();
        estado.conc = null;
        estado.filtro = filtroVazio();
        render(false);
        ctx.toast('Dados financeiros apagados.');
        break;
      }
      case 'conc-cancelar':
        estado.conc = null;
        render(false);
        break;
      case 'conc-inverter':
        if (!estado.conc) break;
        estado.conc.inverter = !estado.conc.inverter;
        recalcularConciliacao();
        render(false);
        break;
      case 'conc-todos':
        if (!estado.conc) break;
        estado.conc.resultado.novos.forEach((n) => estado.conc.selecionados.add(n.i));
        render(false);
        break;
      case 'conc-nenhum':
        if (!estado.conc) break;
        estado.conc.selecionados.clear();
        render(false);
        break;
      case 'conc-aplicar':
        aplicarConciliacao();
        break;
      default:
        break;
    }
  }

  async function aoMudar(e) {
    const el = e.target;
    const f = estado.filtro;
    if (el.name === 'f-categoria') { f.categoria = el.value; render(false); return; }
    if (el.name === 'f-conta') { f.conta = el.value; render(false); return; }
    if (el.name === 'f-entidade') { f.entidade = el.value; render(false); return; }
    if (el.name === 'f-status') { f.status = el.value; render(false); return; }

    if (el.dataset.concNovo !== undefined && estado.conc) {
      const i = Number(el.dataset.concNovo);
      if (el.checked) estado.conc.selecionados.add(i);
      else estado.conc.selecionados.delete(i);
      render(false);
      return;
    }
    if (el.dataset.concTrocar !== undefined && estado.conc) {
      estado.conc.trocarRecarga = el.checked;
      return;
    }
    if (el.dataset.concTransf !== undefined && estado.conc) {
      const i = Number(el.dataset.concTransf);
      if (!el.value) {
        // "Não é investimento": volta a ser uma saída/entrada comum com categoria
        delete estado.conc.transferencias[i];
        if (estado.conc.investir) delete estado.conc.investir[i];
        render(false);
        return;
      }
      const eraTransf = Boolean(estado.conc.transferencias[i]);
      estado.conc.transferencias[i] = el.value;
      if (estado.conc.entre && estado.conc.entre[i]) {
        if (!eraTransf) delete estado.conc.dicas[i];
        render(false);
      }
      return;
    }
    if (el.dataset.concVenc !== undefined && estado.conc) {
      if (!util.validaISO(el.value)) return;
      estado.conc.vencimento = el.value;
      estado.conc.vencimentoEstimado = false;
      recalcularConciliacao();
      render(false);
      return;
    }
    if (el.dataset.concEscopo !== undefined && estado.conc) {
      estado.conc.escopos[Number(el.dataset.concEscopo)] = el.value;
      return;
    }
    if (el.dataset.concCat !== undefined && estado.conc) {
      const i = Number(el.dataset.concCat);
      estado.conc.categorias[i] = el.value;
      estado.conc.categoriasTocadas.add(i);
      return;
    }
    if (el.name === 'arquivo' && el.closest('#fin-conc-form')) {
      const nome = el.files[0] ? el.files[0].name : 'Escolher arquivo OFX, CSV ou PDF';
      const alvo = raiz.querySelector('[data-nome-arquivo]');
      if (alvo) alvo.textContent = nome;
      // Escolheu o arquivo → já simula, sem precisar tocar no botão
      const formConc = el.closest('#fin-conc-form');
      const botao = formConc.querySelector('button[type="submit"]');
      if (el.files[0] && !(botao && botao.disabled)) analisarExtrato(formConc);
      return;
    }
    if (el.id === 'fin-backup-arquivo' && el.files[0]) {
      let obj = null;
      try {
        obj = JSON.parse(await ui.lerArquivoTexto(el.files[0]));
      } catch (err) {
        ctx.toast('Esse arquivo não é um backup válido do Home Center.');
        el.value = '';
        return;
      }
      el.value = '';
      const ok = await ui.confirmar({ titulo: 'Restaurar backup?', mensagem: 'Os dados financeiros atuais deste navegador serão substituídos pelos do arquivo.', rotulo: 'Restaurar', perigo: true });
      if (!ok) return;
      if (store.importar(obj)) {
        estado.conc = null;
        estado.filtro = filtroVazio();
        render(false);
        ctx.toast('Backup restaurado.');
      } else {
        ctx.toast('Esse arquivo não é um backup válido do Home Center.');
      }
    }
  }

  function aoDigitar(e) {
    const el = e.target;
    if (el.id === 'fin-rapido-txt') {
      const alvo = raiz.querySelector('#fin-rapido-preview');
      if (alvo) alvo.innerHTML = htmlPreview(interpretar(el.value));
      return;
    }
    if (el.name === 'f-busca') {
      estado.filtro.busca = el.value;
      atualizarLista();
    }
  }

  function aoEnviar(e) {
    const form = e.target;
    if (form.id === 'fin-rapido') { e.preventDefault(); lancarRapido(); return; }
    if (form.id === 'fin-conc-form') { e.preventDefault(); analisarExtrato(form); return; }
    if (form.id === 'fin-divisao-form') {
      e.preventDefault();
      store.definirDivisaoCasal(form.elements.namedItem('p1').value);
      render(false);
      ctx.toast(`Divisão salva: ${Math.round(store.parteNoCasal('perfil1') * 100)}% / ${Math.round(store.parteNoCasal('perfil2') * 100)}%.`);
      return;
    }
    if (form.id === 'fin-meta-form') {
      e.preventDefault();
      const valor = util.lerValor(form.elements.namedItem('meta').value) || 0;
      store.definirMeta(ctx.perfil, Math.abs(valor));
      render(false);
      ctx.toast(valor ? 'Meta mensal salva.' : 'Meta mensal removida.');
    }
  }

  /* ------------------------------------------------------------------------
     API PÚBLICA DO MÓDULO
     ------------------------------------------------------------------------ */
  HC.financeiro = {
    /**
     * Monta o módulo no viewport do app shell.
     * contexto: { viewport, perfil, nomePerfil(k), corPerfil(k), privado(), toast(msg), irPara(modulo) }
     */
    montar(contexto) {
      ctx = contexto;
      if (ctx.perfil !== 'casal' && !['todos', 'meus', 'casal'].includes(estado.filtro.escopo)) estado.filtro.escopo = 'todos';
      render(true);
    },
    // Exposto para testes manuais no console do navegador
    /** Cor do cartão (banco pelo nome) — usada também no Início. */
    corCartao,
    htmlCarteira,
    gruposBancos,
    htmlPalcoBanco,
    parteDaFatura,
    alternarCarteira,
    /** Abre o Financeiro já numa aba (o Início usa para "Ver faturas"). */
    abrirAba(aba) { if (ABAS.some((a) => a.id === aba)) estado.aba = aba; },
    _interno: { interpretar: (t) => (ctx ? interpretar(t) : null), lerExtrato, cruzar },
  };
})();
