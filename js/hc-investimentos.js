/* ==========================================================================
   HOME CENTER — INVESTIMENTOS
   --------------------------------------------------------------------------
   Cada investimento é uma conta do tipo "investimento" no HC.store:
     • Aporte / resgate entre contas = transferência (aparece no Financeiro e
       não conta como gasto). A importação do extrato já cria essas
       transferências quando reconhece "aplicação", "caixinha", "resgate"...
     • Rendimento = ajuste guardado dentro do investimento ("Atualizar saldo":
       a diferença entre o saldo informado e o calculado).
     • Aporte/resgate de fora das contas cadastradas também vira ajuste.
   Depende de: js/hc-core.js (HC.util, HC.store, HC.ui)
   ========================================================================== */
(function () {
  'use strict';

  const HC = window.HC;
  if (!HC || !HC.store) {
    console.warn('Home Center: carregue js/hc-core.js antes de js/hc-investimentos.js.');
    return;
  }
  const { util, store, ui } = HC;
  const esc = util.esc;
  const brl = util.brl;

  const estado = { meses: 6 };
  let ctx = null;
  let raiz = null;

  /* ------------------------------------------------------------------------
     AUXILIARES
     ------------------------------------------------------------------------ */
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const nomePerfil = (k) => (k === 'casal' ? 'Casal' : ctx.nomePerfil(k));
  const opcao = (valor, texto, sel) => `<option value="${esc(valor)}"${String(valor) === String(sel) ? ' selected' : ''}>${esc(texto)}</option>`;
  const produto = (id) => HC.PRODUTOS_INVEST.find((p) => p.id === id) || HC.PRODUTOS_INVEST[HC.PRODUTOS_INVEST.length - 1];
  const estaNaTela = () => Boolean(raiz && document.contains(raiz));
  const nomeMesCurto = (m) => util.nomeMes(m).split(' ')[0].slice(0, 3).toLowerCase();
  const sinal = (c) => `${c > 0 ? '+' : c < 0 ? '−' : ''}${brl(Math.abs(c))}`;
  const corSinal = (c) => (c > 0 ? 'text-emerald-300' : c < 0 ? 'text-rose-300' : 'text-white/70');

  const investimentos = () => store.investimentos(ctx.perfil)
    .slice().sort((a, b) => store.saldoConta(b.id) - store.saldoConta(a.id));

  /** Contas de onde sai / para onde volta o dinheiro (sem cartão nem investimento). */
  const contasDinheiro = () => store.contasLancaveis(ctx.perfil).filter((c) => !['cartao', 'investimento'].includes(c.tipo));

  /** Movimentos de um investimento: transferências (Financeiro) + ajustes (rendimento etc.). */
  function movimentos(c, mes) {
    const lista = [];
    store.transacoes().forEach((t) => {
      if (t.tipo !== 'transferencia') return;
      if (t.contaDestinoId === c.id) lista.push({ tipo: 'aporte', valor: t.valor, data: t.data, desc: t.descricao, conta: t.contaId, txId: t.id });
      else if (t.contaId === c.id) lista.push({ tipo: 'resgate', valor: -t.valor, data: t.data, desc: t.descricao, conta: t.contaDestinoId, txId: t.id });
    });
    ((c.invest && c.invest.ajustes) || []).forEach((a) => {
      lista.push({ tipo: a.tipo, valor: a.valor, data: a.data, desc: a.obs, ajId: a.id, externo: a.tipo !== 'rendimento' });
    });
    return lista
      .filter((m) => !mes || util.mesDe(m.data) === mes)
      .sort((a, b) => b.data.localeCompare(a.data));
  }

  function totaisDoMes(lista, mes) {
    const r = { aportes: 0, resgates: 0, rendimento: 0 };
    lista.forEach((c) => movimentos(c, mes).forEach((m) => {
      if (m.tipo === 'aporte') r.aportes += m.valor;
      else if (m.tipo === 'resgate') r.resgates += -m.valor;
      else r.rendimento += m.valor;
    }));
    return r;
  }

  /** Quanto falta para a meta e quanto guardar por mês até o prazo. */
  function progressoMeta(c) {
    const inv = c.invest || {};
    if (!inv.meta) return null;
    const saldo = store.saldoConta(c.id);
    const pct = Math.max(0, Math.min(100, Math.round((saldo / inv.meta) * 100)));
    const falta = Math.max(0, inv.meta - saldo);
    let porMes = null;
    if (inv.prazo && falta) {
      const meses = Math.max(1, (Number(inv.prazo.slice(0, 4)) - Number(util.mesAtual().slice(0, 4))) * 12
        + Number(inv.prazo.slice(5, 7)) - Number(util.mesAtual().slice(5, 7)));
      porMes = Math.ceil(falta / meses);
    }
    return { pct, falta, porMes };
  }

  /* ------------------------------------------------------------------------
     TELA
     ------------------------------------------------------------------------ */
  function htmlVazio() {
    const passo = (n, titulo, texto) => `
      <div class="hc-panel p-4">
        <span class="hc-chip hc-accent-text">${n}</span>
        <h3 class="text-sm font-semibold text-white mt-2">${titulo}</h3>
        <p class="text-xs text-white/55 mt-1 leading-relaxed">${texto}</p>
      </div>`;
    return `
      <section class="hc-panel p-6 sm:p-8">
        <h2 class="text-lg font-bold text-white">Comece pelos investimentos que vocês já têm</h2>
        <p class="text-sm text-white/60 mt-2 leading-relaxed">Cadastre cada caixinha, CDB, Tesouro ou corretora com o saldo de hoje. Depois disso, o resto anda sozinho.</p>
        <button type="button" class="hc-btn hc-btn-accent mt-4" data-acao="novo">${ui.icone('mais', 'w-3.5 h-3.5')} Novo investimento</button>
      </section>
      <div class="grid sm:grid-cols-3 gap-3">
        ${passo('01', 'Cadastre com o saldo atual', 'Nome, tipo (caixinha, CDB, Tesouro…), de quem é e, se quiser, uma meta com prazo.')}
        ${passo('02', 'Aportes vêm do extrato', 'Ao importar o extrato no Financeiro, "aplicação", "caixinha", "resgate" viram aporte ou resgate aqui, sem contar como gasto.')}
        ${passo('03', 'Atualize o saldo no fim do mês', 'Informe quanto tem hoje: a diferença vira o rendimento do mês.')}
      </div>`;
  }

  /* ---------- Metas (do casal ou pessoais) ---------- */
  const metas = () => store.metas(ctx.perfil);
  const corDono = (k) => (k === 'casal' ? 'rgb(var(--hc-accent-rgb))' : ctx.corPerfil(k));
  const ordinal = (n) => `${n}ª`;

  function progressoDaMeta(e) {
    const partes = store.partesMeta(e);
    const total = partes.reduce((s, p) => s + Math.max(0, p.saldo), 0);
    const alvo = e.meta.alvo || 0;
    const pct = alvo ? Math.min(100, Math.round((total / alvo) * 100)) : 0;
    const falta = Math.max(0, alvo - total);
    let porMes = null;
    if (e.meta.prazo && falta) {
      const atual = util.mesAtual();
      const meses = Math.max(1, (Number(e.meta.prazo.slice(0, 4)) - Number(atual.slice(0, 4))) * 12 + Number(e.meta.prazo.slice(5, 7)) - Number(atual.slice(5, 7)));
      porMes = Math.ceil(falta / meses);
    }
    // Soma por pessoa (Casal / cada perfil)
    const porDono = {};
    partes.forEach((p) => { porDono[p.dono] = (porDono[p.dono] || 0) + Math.max(0, p.saldo); });
    return { partes, total, alvo, pct, falta, porMes, porDono, concluida: Boolean(alvo) && total >= alvo };
  }

  /** Saldo pessoal (do outro ou meu) que entra nas metas do casal, sem repetir conta. */
  function compartilhadoNoCasal(listaVisivel) {
    const vistos = new Set(listaVisivel.map((c) => c.id));
    let soma = 0;
    store.metas('casal').forEach((e) => store.partesMeta(e).forEach((p) => {
      if (vistos.has(p.contaId)) return;
      vistos.add(p.contaId);
      soma += Math.max(0, p.saldo);
    }));
    return soma;
  }

  function htmlMetas() {
    const lista = metas();
    const agora = lista.find((e) => !progressoDaMeta(e).concluida);
    const card = (e, i) => {
      const r = progressoDaMeta(e);
      const status = r.concluida ? '<span class="hc-chip hc-chip-ok">Concluída</span>'
        : e === agora ? '<span class="hc-chip hc-accent-text">Agora</span>' : '<span class="hc-chip">Depois</span>';
      const donos = Object.entries(r.porDono).filter(([, v]) => v > 0);
      return `
        <article class="hc-panel p-4 min-w-0${e === agora ? ' ring-1 ring-[rgba(var(--hc-accent-rgb),0.35)]' : ''}">
          <div class="flex items-start gap-3">
            <span class="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 text-[13px] font-bold hc-accent-text" style="background:rgba(var(--hc-accent-rgb),0.12)">${ordinal(i + 1)}</span>
            <button type="button" class="min-w-0 flex-1 text-left" data-acao="editar-meta" data-id="${esc(e.id)}">
              <span class="block text-[14px] font-semibold text-white truncate">${esc(e.nome)}</span>
              <span class="block text-[11px] text-white/50 truncate">${e.escopo === 'casal' ? 'Meta do casal' : `Meta de ${esc(nomePerfil(e.escopo))}`}${e.meta.prazo ? ` · até ${esc(nomeMesCurto(e.meta.prazo))}/${esc(e.meta.prazo.slice(2, 4))}` : ''} · ${plural(r.partes.length, 'investimento', 'investimentos')}</span>
            </button>
            ${status}
          </div>
          <div class="flex items-baseline justify-between gap-2 mt-3">
            <span class="text-lg font-bold text-white hc-money">${brl(r.total)}</span>
            <span class="text-[12px] text-white/55">de <span class="hc-money">${brl(r.alvo)}</span> · ${r.pct}%</span>
          </div>
          <div class="flex h-2.5 rounded-full overflow-hidden bg-white/[0.07] mt-1.5">
            ${r.alvo ? donos.map(([k, v]) => `<span style="width:${Math.min(100, (v / r.alvo) * 100)}%;background:${corDono(k)}" title="${esc(nomePerfil(k))}: ${esc(brl(v))}"></span>`).join('') : ''}
          </div>
          <div class="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[11px] text-white/60">
            ${donos.length ? donos.map(([k, v]) => `<span class="inline-flex items-center gap-1"><i class="w-2 h-2 rounded-full inline-block" style="background:${corDono(k)}"></i>${esc(nomePerfil(k))} <span class="hc-money text-white/80">${brl(v)}</span></span>`).join('') : '<span>Escolha os investimentos que somam nesta meta.</span>'}
          </div>
          ${!r.concluida && r.falta ? `<p class="text-[11px] text-white/45 mt-1.5">Faltam <span class="hc-money">${brl(r.falta)}</span>${r.porMes ? ` · guardar <span class="hc-money">${brl(r.porMes)}</span>/mês` : ''}</p>` : ''}
          <div class="flex justify-end gap-1 mt-2">
            ${i > 0 ? `<button type="button" class="hc-icon-btn" data-acao="meta-subir" data-id="${esc(e.id)}" aria-label="Fazer antes">${ui.icone('esq', 'w-3.5 h-3.5 rotate-90')}</button>` : ''}
            ${i < lista.length - 1 ? `<button type="button" class="hc-icon-btn" data-acao="meta-descer" data-id="${esc(e.id)}" aria-label="Fazer depois">${ui.icone('dir', 'w-3.5 h-3.5 rotate-90')}</button>` : ''}
          </div>
        </article>`;
    };
    return `
      <section class="space-y-3">
        <div class="hc-panel px-4 py-3 sm:px-5 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-sm font-semibold text-white">Metas</h2>
            <p class="text-[11px] text-white/50">Uma de cada vez: primeiro a de cima, depois a próxima.</p>
          </div>
          <button type="button" class="hc-btn hc-btn-sm shrink-0" data-acao="nova-meta">${ui.icone('alvo', 'w-3.5 h-3.5')} Nova meta</button>
        </div>
        ${lista.length ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${lista.map(card).join('')}</div>` : `
          <div class="hc-panel p-4 text-sm text-white/60">Crie metas como <b class="text-white/85">Primeiros R$ 100 mil</b> (do casal) e depois <b class="text-white/85">Viagem</b>. Cada um escolhe quais investimentos somam.</div>`}
      </section>`;
  }

  function htmlResumo(lista) {
    const mes = util.mesAtual();
    const doCasal = ctx.perfil === 'casal' ? compartilhadoNoCasal(lista) : 0;
    const total = lista.reduce((s, c) => s + store.saldoConta(c.id), 0) + doCasal;
    const t = totaisDoMes(lista, mes);
    const card = (titulo, valor, nota, cor) => `
      <div class="hc-panel p-4">
        <span class="block text-xs text-white/55">${titulo}</span>
        <span class="block text-xl sm:text-2xl font-bold mt-1 hc-money ${cor || 'text-white'}">${valor}</span>
        <span class="block text-[11px] text-white/45 mt-0.5">${nota}</span>
      </div>`;
    return `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${card(ctx.perfil === 'casal' ? 'Patrimônio do casal' : 'Patrimônio investido', brl(total), doCasal ? `inclui <span class="hc-money">${brl(doCasal)}</span> pessoais nas metas` : plural(lista.length, 'investimento', 'investimentos'))}
        ${card(`Aportes em ${nomeMesCurto(mes)}`, brl(t.aportes), 'entrou nos investimentos', 'text-emerald-300')}
        ${card(`Resgates em ${nomeMesCurto(mes)}`, brl(t.resgates), 'voltou para as contas', t.resgates ? 'text-amber-200' : 'text-white')}
        ${card(`Rendimento em ${nomeMesCurto(mes)}`, sinal(t.rendimento), t.rendimento ? 'pelo saldo atualizado' : 'atualize o saldo no fim do mês', corSinal(t.rendimento))}
      </div>`;
  }

  function htmlEvolucao(lista) {
    const atual = util.mesAtual();
    const desde = lista.reduce((m, c) => ((c.invest && c.invest.desde) && c.invest.desde < m ? c.invest.desde : m), atual);
    const meses = [];
    for (let k = estado.meses - 1; k >= 0; k -= 1) {
      const m = util.addMeses(atual, -k);
      if (m >= desde) meses.push(m);
    }
    const pontos = meses.map((m) => {
      const fim = m === atual ? util.hoje() : util.ultimoDiaMes(m);
      return { m, v: lista.reduce((s, c) => s + ((c.invest && c.invest.desde) <= m ? store.saldoContaAte(c.id, fim) : 0), 0) };
    });
    const max = Math.max(1, ...pontos.map((p) => p.v));
    const primeiro = pontos[0] ? pontos[0].v : 0;
    const ultimo = pontos.length ? pontos[pontos.length - 1].v : 0;
    const cresc = ultimo - primeiro;

    // Distribuição por tipo
    const porTipo = {};
    lista.forEach((c) => {
      const p = (c.invest && c.invest.produto) || 'outro';
      porTipo[p] = (porTipo[p] || 0) + Math.max(0, store.saldoConta(c.id));
    });
    const totalPos = Object.values(porTipo).reduce((s, v) => s + v, 0) || 1;
    const fatias = Object.entries(porTipo).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);

    return `
      <div class="grid grid-cols-1 lg:grid-cols-5 gap-3">
        <section class="hc-panel p-4 sm:p-5 lg:col-span-3 min-w-0">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-sm font-semibold text-white">Evolução</h2>
            <div class="flex gap-1 shrink-0">
              ${[6, 12].map((n) => `<button type="button" class="hc-chip${estado.meses === n ? ' hc-chip-sel' : ''}" data-acao="meses" data-valor="${n}">${n} meses</button>`).join('')}
            </div>
          </div>
          ${pontos.length > 1 ? `<p class="text-[11px] text-white/50 mt-1">Desde ${esc(nomeMesCurto(pontos[0].m))}: <span class="hc-money ${corSinal(cresc)}">${sinal(cresc)}</span></p>` : '<p class="text-[11px] text-white/50 mt-1">O gráfico cresce a cada mês.</p>'}
          <div class="flex items-end justify-center gap-1.5 h-36 mt-4">
            ${pontos.map((p) => `
              <div class="flex-1 max-w-[4.5rem] h-full flex flex-col items-center justify-end gap-1 min-w-0" title="${esc(util.nomeMes(p.m))}: ${esc(brl(p.v))}">
                <span class="text-[9.5px] text-white/55 hc-money truncate max-w-full">${esc(brl(p.v).replace(/,\d{2}$/, ''))}</span>
                <span class="w-full rounded-t-md" style="height:${Math.max(3, Math.round((p.v / max) * 100))}%;background:rgba(var(--hc-accent-rgb), ${p.m === atual ? 0.9 : 0.45})"></span>
              </div>`).join('')}
          </div>
          <div class="flex justify-center gap-1.5 mt-1.5">
            ${pontos.map((p) => `<span class="flex-1 max-w-[4.5rem] text-center text-[10px] ${p.m === atual ? 'text-white' : 'text-white/45'}">${esc(nomeMesCurto(p.m))}</span>`).join('')}
          </div>
        </section>
        <section class="hc-panel p-4 sm:p-5 lg:col-span-2 min-w-0">
          <h2 class="text-sm font-semibold text-white">Onde está o dinheiro</h2>
          <div class="flex h-3 rounded-full overflow-hidden mt-4 bg-white/5">
            ${fatias.map(([id, v]) => `<span style="width:${(v / totalPos) * 100}%;background:${produto(id).cor}"></span>`).join('')}
          </div>
          <div class="mt-4 space-y-2">
            ${fatias.length ? fatias.map(([id, v]) => `
              <div class="flex items-center gap-2 text-[12.5px]">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${produto(id).cor}"></span>
                <span class="flex-1 min-w-0 truncate text-white/75">${esc(produto(id).nome)}</span>
                <span class="text-white/45 w-9 text-right shrink-0">${Math.round((v / totalPos) * 100)}%</span>
                <span class="hc-money text-white text-right shrink-0">${brl(v)}</span>
              </div>`).join('') : '<p class="text-xs text-white/50">Sem saldo ainda.</p>'}
          </div>
        </section>
      </div>`;
  }

  function htmlCard(c) {
    const p = produto(c.invest && c.invest.produto);
    const saldo = store.saldoConta(c.id);
    const doMes = movimentos(c, util.mesAtual());
    const rendeu = doMes.filter((m) => m.tipo === 'rendimento').reduce((s, m) => s + m.valor, 0);
    const meta = progressoMeta(c);
    const inv = c.invest || {};
    return `
      <article class="hc-panel p-4 flex flex-col gap-3 min-w-0" style="border-left:3px solid ${p.cor}">
        <button type="button" class="flex items-start gap-3 text-left w-full" data-acao="detalhe" data-id="${esc(c.id)}">
          <span class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style="background:${p.cor}22;color:${p.cor}">${ui.icone(p.id === 'caixinha' || p.id === 'poupanca' ? 'cofrinho' : p.id === 'acoes' || p.id === 'cripto' ? 'pulso' : 'alvo', 'w-5 h-5')}</span>
          <span class="min-w-0 flex-1">
            <span class="block text-[14px] font-semibold text-white truncate">${esc(c.nome)}</span>
            <span class="block text-[11px] text-white/50 truncate">${esc(p.nome)} · ${esc(nomePerfil(c.dono))}${inv.rentab ? ` · ${esc(inv.rentab)}` : ''}</span>
          </span>
          <span class="text-right shrink-0">
            <span class="block text-[16px] font-bold text-white hc-money">${brl(saldo)}</span>
            ${rendeu ? `<span class="block text-[11px] hc-money ${corSinal(rendeu)}">${sinal(rendeu)} no mês</span>` : ''}
          </span>
        </button>
        ${meta ? `
          <div>
            <div class="flex justify-between text-[11px] text-white/55"><span>Meta ${brl(inv.meta)}${inv.prazo ? ` até ${esc(nomeMesCurto(inv.prazo))}/${esc(inv.prazo.slice(2, 4))}` : ''}</span><span class="text-white/80">${meta.pct}%</span></div>
            <div class="h-2 rounded-full bg-white/[0.07] mt-1 overflow-hidden"><span class="block h-full rounded-full" style="width:${meta.pct}%;background:${p.cor}"></span></div>
            <p class="text-[11px] text-white/45 mt-1">${meta.falta ? `Faltam <span class="hc-money">${brl(meta.falta)}</span>${meta.porMes ? ` · guardar <span class="hc-money">${brl(meta.porMes)}</span>/mês` : ''}` : 'Meta alcançada 🎉'}</p>
          </div>` : ''}
        <div class="grid grid-cols-3 gap-2 min-w-0">
          <button type="button" class="hc-btn hc-btn-sm justify-center !px-1" data-acao="aporte" data-id="${esc(c.id)}">${ui.icone('entrada', 'w-3.5 h-3.5')} Aportar</button>
          <button type="button" class="hc-btn hc-btn-sm justify-center !px-1" data-acao="resgate" data-id="${esc(c.id)}">${ui.icone('saida', 'w-3.5 h-3.5')} Resgatar</button>
          <button type="button" class="hc-btn hc-btn-sm justify-center !px-1" data-acao="saldo" data-id="${esc(c.id)}">${ui.icone('pulso', 'w-3.5 h-3.5')} Saldo</button>
        </div>
      </article>`;
  }

  function render(entrada) {
    const vp = ctx.viewport;
    const rolagem = vp.scrollTop;
    const lista = investimentos();
    const cabecalho = `
      <section class="hc-panel px-4 py-3 sm:px-5 flex items-center justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-sm font-semibold text-white">${ctx.perfil === 'casal' ? 'Visão do casal' : `Visão de ${esc(nomePerfil(ctx.perfil))}`}</h2>
          <p class="text-[11px] text-white/50 truncate">${ctx.perfil === 'casal' ? 'Investimentos do casal e metas a dois · troque a visão no botão do topo' : 'Seus investimentos + os do casal · troque a visão no botão do topo'}</p>
        </div>
        <button type="button" class="hc-btn hc-btn-accent hc-btn-sm shrink-0" data-acao="novo">${ui.icone('mais', 'w-3.5 h-3.5')} Novo</button>
      </section>`;
    const temMetas = metas().length > 0;
    const corpo = lista.length || temMetas
      ? `${htmlResumo(lista)}${htmlMetas()}${lista.length ? `${htmlEvolucao(lista)}<div class="grid grid-cols-1 md:grid-cols-2 gap-3">${lista.map(htmlCard).join('')}</div>` : htmlVazio()}`
      : htmlVazio();
    vp.innerHTML = `<div id="inv-root" class="${entrada ? 'module-enter ' : ''}space-y-4">${lista.length || temMetas ? cabecalho : ''}${corpo}</div>`;
    raiz = vp.querySelector('#inv-root');
    raiz.addEventListener('click', aoClicar);
    vp.scrollTop = entrada ? 0 : rolagem;
  }

  const redesenhar = () => {
    store.atualizarParciaisMetas();
    if (estaNaTela()) render(false);
  };

  /* ------------------------------------------------------------------------
     FORMULÁRIOS
     ------------------------------------------------------------------------ */
  function abrirForm(c) {
    const novo = !c;
    const inv = (c && c.invest) || {};
    const escopos = store.escoposPermitidos(ctx.perfil, c ? c.dono : null);
    const donoPadrao = c ? c.dono : (ctx.perfil === 'casal' ? 'casal' : ctx.perfil);
    ui.modal({
      titulo: novo ? 'Novo investimento' : 'Editar investimento',
      subtitulo: novo ? 'Use o saldo de hoje. Os próximos aportes e resgates entram pelo extrato ou pelos botões do cartão.' : null,
      corpo: `
        <form class="space-y-3" data-form-inv>
          <label class="block"><span class="hc-label">Nome</span>
            <input class="hc-field" name="nome" required maxlength="60" placeholder="Ex.: Caixinha Viagem, CDB Inter" value="${esc(c ? c.nome : '')}" data-foco></label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="hc-label">Tipo</span>
              <select class="hc-field" name="produto">${HC.PRODUTOS_INVEST.map((p) => opcao(p.id, p.nome, inv.produto || 'caixinha')).join('')}</select></label>
            <label class="block"><span class="hc-label">De quem é</span>
              <select class="hc-field" name="dono">${escopos.map((k) => opcao(k, nomePerfil(k), donoPadrao)).join('')}</select></label>
          </div>
          ${novo ? `<label class="block"><span class="hc-label">Saldo hoje</span>
            <input class="hc-field !text-base font-semibold" name="saldo" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00"></label>` : ''}
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="hc-label">Meta (opcional)</span>
              <input class="hc-field" name="meta" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" value="${inv.meta ? util.centavosParaTexto(inv.meta) : ''}"></label>
            <label class="block"><span class="hc-label">Até quando (opcional)</span>
              <input class="hc-field" type="month" name="prazo" value="${esc(inv.prazo || '')}"></label>
          </div>
          <label class="block"><span class="hc-label">Rentabilidade (opcional)</span>
            <input class="hc-field" name="rentab" maxlength="40" placeholder="Ex.: 100% do CDI, IPCA + 6%" value="${esc(inv.rentab || '')}"></label>
          <label class="block"><span class="hc-label">Como aparece no extrato (opcional)</span>
            <input class="hc-field" name="palavras" maxlength="80" placeholder="Ex.: aplicação RDB, caixinha viagem" value="${esc(inv.palavras || '')}">
            <span class="block text-[11px] text-white/45 mt-1">Ajuda a importação a mandar o aporte para este investimento quando houver mais de um.</span></label>
          <div class="flex flex-wrap justify-between gap-2 pt-2">
            ${novo ? '<span></span>' : `<button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir</button>`}
            <div class="flex gap-2">
              <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
              <button type="submit" class="hc-btn hc-btn-accent">${novo ? 'Cadastrar' : 'Salvar'}</button>
            </div>
          </div>
        </form>`,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        const excluir = painel.querySelector('[data-excluir]');
        if (excluir) {
          excluir.addEventListener('click', async () => {
            const uso = store.usoConta(c.id);
            if (uso) {
              ctx.toast(`"${c.nome}" tem ${plural(uso, 'aporte ou resgate', 'aportes ou resgates')} no Financeiro. Apague-os lá antes de excluir.`);
              return;
            }
            const ok = await ui.confirmar({
              titulo: 'Excluir investimento?',
              mensagem: `"${c.nome}" e o histórico de rendimento serão apagados.`,
              rotulo: 'Excluir',
              perigo: true,
            });
            if (!ok) return;
            store.removerConta(c.id);
            fechar();
            ctx.toast('Investimento excluído.');
            redesenhar();
          });
        }
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const f = new FormData(form);
          const nome = String(f.get('nome') || '').trim();
          if (!nome) return;
          const salvo = store.salvarConta(Object.assign({}, c || {}, {
            nome,
            tipo: 'investimento',
            dono: f.get('dono'),
            saldoInicial: novo ? Math.max(0, util.lerValor(f.get('saldo')) || 0) : c.saldoInicial,
            invest: Object.assign({}, inv, {
              produto: f.get('produto'),
              meta: Math.max(0, util.lerValor(f.get('meta')) || 0),
              prazo: f.get('prazo') || null,
              rentab: f.get('rentab'),
              palavras: f.get('palavras'),
            }),
          }));
          fechar();
          ctx.toast(novo ? `"${salvo.nome}" cadastrado.` : 'Investimento salvo.');
          redesenhar();
        });
      },
    });
  }

  /** Aporte (entra) ou resgate (sai). Com conta = transferência no Financeiro; sem conta = ajuste. */
  function abrirMovimento(c, tipo) {
    const aporte = tipo === 'aporte';
    const contas = contasDinheiro();
    const padrao = contas.find((x) => x.dono === c.dono) || contas[0];
    ui.modal({
      titulo: `${aporte ? 'Aportar em' : 'Resgatar de'} ${c.nome}`,
      subtitulo: `Saldo agora: ${brl(store.saldoConta(c.id))}`,
      largura: 'max-w-md',
      corpo: `
        <form class="space-y-3">
          <label class="block"><span class="hc-label">Valor</span>
            <input class="hc-field !text-base font-semibold" name="valor" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" required data-foco></label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="hc-label">Data</span>
              <input class="hc-field" type="date" name="data" value="${util.hoje()}" required></label>
            <label class="block"><span class="hc-label">${aporte ? 'Saiu da conta' : 'Voltou para a conta'}</span>
              <select class="hc-field" name="conta">
                ${contas.map((x) => opcao(x.id, x.nome, padrao && padrao.id)).join('')}
                ${opcao('', 'Nenhuma (fora do app)', contas.length ? 'x' : '')}
              </select></label>
          </div>
          <p class="text-[11px] text-white/45">${aporte
            ? 'Com uma conta escolhida, vira uma transferência no Financeiro (não conta como gasto). Quando o extrato chegar, ele só confirma.'
            : 'Com uma conta escolhida, vira uma transferência de volta no Financeiro.'}</p>
          <div class="flex justify-end gap-2 pt-1">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-accent">${aporte ? 'Aportar' : 'Resgatar'}</button>
          </div>
        </form>`,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const f = new FormData(form);
          const valor = Math.abs(util.lerValor(f.get('valor')) || 0);
          const data = util.validaISO(f.get('data')) ? f.get('data') : util.hoje();
          if (!valor) return;
          const contaId = f.get('conta');
          const outra = contaId ? store.conta(contaId) : null;
          if (outra) {
            store.salvarTransacao({
              tipo: 'transferencia', valor, data,
              descricao: `${aporte ? 'Aporte em' : 'Resgate de'} ${c.nome}`,
              contaId: aporte ? outra.id : c.id,
              contaDestinoId: aporte ? c.id : outra.id,
              escopo: outra.dono !== 'casal' ? outra.dono : c.dono,
              autor: ctx.perfil, origem: 'investimentos',
            });
          } else {
            store.ajustarInvestimento(c.id, { tipo, valor: aporte ? valor : -valor, data, obs: aporte ? 'Aporte de fora das contas' : 'Resgate para fora das contas' });
          }
          fechar();
          ctx.toast(`${aporte ? 'Aporte' : 'Resgate'} de ${brl(valor)} registrado.`);
          redesenhar();
        });
      },
    });
  }

  /** Atualizar saldo: a diferença para o saldo calculado vira rendimento. */
  function abrirSaldo(c) {
    const atual = store.saldoConta(c.id);
    ui.modal({
      titulo: `Atualizar saldo · ${c.nome}`,
      subtitulo: 'Veja no app do banco quanto tem hoje. A diferença vira o rendimento (ou a perda) do período.',
      largura: 'max-w-md',
      corpo: `
        <form class="space-y-3">
          <p class="text-sm text-white/70">Saldo no Home Center: <b class="hc-money text-white">${brl(atual)}</b></p>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="hc-label">Saldo de verdade</span>
              <input class="hc-field !text-base font-semibold" name="saldo" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="0,00" required data-foco></label>
            <label class="block"><span class="hc-label">Data</span>
              <input class="hc-field" type="date" name="data" value="${util.hoje()}" required></label>
          </div>
          <p class="text-sm" data-dif>&nbsp;</p>
          <div class="flex justify-end gap-2 pt-1">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-accent">Salvar</button>
          </div>
        </form>`,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        const campo = form.querySelector('[name="saldo"]');
        const dif = form.querySelector('[data-dif]');
        painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        campo.addEventListener('input', () => {
          const v = util.lerValor(campo.value);
          if (v == null) { dif.innerHTML = '&nbsp;'; return; }
          const d = v - atual;
          dif.innerHTML = d
            ? `${d > 0 ? 'Rendeu' : 'Caiu'} <b class="hc-money ${corSinal(d)}">${brl(Math.abs(d))}</b>${atual > 0 ? ` (${((d / atual) * 100).toFixed(2).replace('.', ',')}%)` : ''}`
            : 'Sem diferença.';
        });
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const v = util.lerValor(campo.value);
          if (v == null) return;
          const d = v - atual;
          const data = util.validaISO(form.elements.data.value) ? form.elements.data.value : util.hoje();
          if (d) store.ajustarInvestimento(c.id, { tipo: 'rendimento', valor: d, data, obs: d > 0 ? 'Rendimento' : 'Desvalorização' });
          fechar();
          ctx.toast(d ? `Saldo atualizado: ${sinal(d)}.` : 'O saldo já estava certo.');
          redesenhar();
        });
      },
    });
  }

  /** Histórico do investimento. */
  function abrirDetalhe(c) {
    const p = produto(c.invest && c.invest.produto);
    const lista = movimentos(c);
    const nomeConta = (id) => { const x = id && store.conta(id); return x ? x.nome : ''; };
    const rotulo = { aporte: 'Aporte', resgate: 'Resgate', rendimento: 'Rendimento' };
    ui.modal({
      titulo: c.nome,
      subtitulo: `${p.nome} · ${nomePerfil(c.dono)} · saldo ${brl(store.saldoConta(c.id))}`,
      corpo: `
        <div class="space-y-1.5 max-h-[50vh] overflow-y-auto hc-scroll pr-1">
          ${lista.length ? lista.map((m) => `
            <div class="flex items-center gap-3 py-2 border-b border-white/[0.06]">
              <span class="min-w-0 flex-1">
                <span class="block text-[13px] text-white truncate">${esc(m.tipo === 'rendimento' && m.valor < 0 ? 'Desvalorização' : rotulo[m.tipo])}${m.desc && m.tipo !== 'rendimento' ? ` <span class="text-white/45">· ${esc(m.desc)}</span>` : ''}</span>
                <span class="block text-[11px] text-white/45">${util.fmtData(m.data)}${m.conta ? ` · ${m.tipo === 'aporte' ? 'de' : 'para'} ${esc(nomeConta(m.conta))}` : ''}${m.txId ? ' · no Financeiro' : ''}</span>
              </span>
              <span class="hc-money text-[13px] ${corSinal(m.valor)}">${sinal(m.valor)}</span>
              ${m.ajId ? `<button type="button" class="hc-icon-btn" data-apagar="${esc(m.ajId)}" aria-label="Apagar este registro">${ui.icone('lixo', 'w-3.5 h-3.5')}</button>` : '<span class="w-8"></span>'}
            </div>`).join('') : '<p class="text-sm text-white/55">Nenhum movimento ainda. O saldo inicial foi o do cadastro.</p>'}
          <p class="text-[11px] text-white/40 pt-2">Saldo do cadastro: <span class="hc-money">${brl(c.saldoInicial || 0)}</span></p>
        </div>
        <div class="flex flex-wrap justify-end gap-2 mt-5">
          <button type="button" class="hc-btn" data-editar>${ui.icone('nota', 'w-3.5 h-3.5')} Editar</button>
          <button type="button" class="hc-btn hc-btn-accent" data-saldo>${ui.icone('pulso', 'w-3.5 h-3.5')} Atualizar saldo</button>
        </div>`,
      aoMontar: (painel, fechar) => {
        painel.querySelector('[data-editar]').addEventListener('click', () => { fechar(); abrirForm(store.conta(c.id)); });
        painel.querySelector('[data-saldo]').addEventListener('click', () => { fechar(); abrirSaldo(store.conta(c.id)); });
        painel.querySelectorAll('[data-apagar]').forEach((b) => b.addEventListener('click', async () => {
          const ok = await ui.confirmar({ titulo: 'Apagar registro?', mensagem: 'O saldo do investimento volta a ser calculado sem ele.', rotulo: 'Apagar', perigo: true });
          if (!ok) return;
          store.removerAjusteInvestimento(c.id, b.dataset.apagar);
          fechar();
          redesenhar();
          abrirDetalhe(store.conta(c.id));
        }));
      },
    });
  }

  /** Nova meta ou editar. Cada um marca os próprios investimentos; o do outro aparece só com o saldo. */
  function abrirMeta(e) {
    const nova = !e;
    const m = (e && e.meta) || { alvo: 0, prazo: null, contas: [], parciais: {} };
    const escopos = store.escoposPermitidos(ctx.perfil, e ? e.escopo : null);
    const escopoPadrao = e ? e.escopo : (ctx.perfil === 'casal' ? 'casal' : ctx.perfil);
    const meus = store.contasLancaveis(ctx.perfil).filter((c) => c.tipo === 'investimento');
    const idsMeus = new Set(meus.map((c) => c.id));
    const doOutro = store.partesMeta(e || { meta: m }).filter((p) => !idsMeus.has(p.contaId));
    const marcado = (c) => (nova ? c.dono === 'casal' || (escopoPadrao !== 'casal' && c.dono === escopoPadrao) : m.contas.includes(c.id));
    ui.modal({
      titulo: nova ? 'Nova meta' : 'Editar meta',
      subtitulo: 'Escolha quais investimentos somam. Numa meta do casal, um investimento pessoal mostra ao outro só o nome e o saldo.',
      corpo: `
        <form class="space-y-3">
          <label class="block"><span class="hc-label">Nome</span>
            <input class="hc-field" name="nome" required maxlength="60" placeholder="Ex.: Primeiros R$ 100 mil, Viagem" value="${esc(e ? e.nome : '')}" data-foco></label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block"><span class="hc-label">Valor da meta</span>
              <input class="hc-field" name="alvo" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="100.000,00" required value="${m.alvo ? util.centavosParaTexto(m.alvo) : ''}"></label>
            <label class="block"><span class="hc-label">Até quando (opcional)</span>
              <input class="hc-field" type="month" name="prazo" value="${esc(m.prazo || '')}"></label>
          </div>
          <label class="block"><span class="hc-label">De quem é a meta</span>
            <select class="hc-field" name="escopo">${escopos.map((k) => opcao(k, k === 'casal' ? 'Do casal (os dois veem)' : `Só de ${nomePerfil(k)}`, escopoPadrao)).join('')}</select></label>
          <fieldset>
            <span class="hc-label">Investimentos que somam</span>
            <div class="space-y-1.5 mt-1 max-h-56 overflow-y-auto hc-scroll pr-1">
              ${meus.length ? meus.map((c) => `
                <label class="flex items-center gap-2.5 text-[13px] text-white/85 cursor-pointer" data-inv-dono="${esc(c.dono)}">
                  <input type="checkbox" class="hc-check" name="contas" value="${esc(c.id)}"${marcado(c) ? ' checked' : ''}>
                  <span class="min-w-0 flex-1 truncate">${esc(c.nome)} <span class="text-white/45">· ${esc(nomePerfil(c.dono))}</span></span>
                  <span class="hc-money text-white/60 text-[12px]">${brl(store.saldoConta(c.id))}</span>
                </label>`).join('') : '<p class="text-xs text-white/50">Cadastre um investimento primeiro.</p>'}
              ${doOutro.map((p) => `
                <div class="flex items-center gap-2.5 text-[13px] text-white/55">
                  <input type="checkbox" class="hc-check" checked disabled>
                  <span class="min-w-0 flex-1 truncate">${esc(p.nome)} <span class="text-white/40">· de ${esc(nomePerfil(p.dono))} (só ${p.dono === 'casal' ? 'quem enxerga' : 'o dono'} tira)</span></span>
                  <span class="hc-money text-[12px]">${brl(p.saldo)}</span>
                </div>`).join('')}
            </div>
            <p class="text-[11px] text-white/45 mt-1.5" data-aviso-pessoal></p>
          </fieldset>
          <div class="flex flex-wrap justify-between gap-2 pt-2">
            ${nova ? '<span></span>' : `<button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir meta</button>`}
            <div class="flex gap-2">
              <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
              <button type="submit" class="hc-btn hc-btn-accent">${nova ? 'Criar meta' : 'Salvar'}</button>
            </div>
          </div>
        </form>`,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        painel.querySelector('[data-cancelar]').addEventListener('click', fechar);
        const aviso = form.querySelector('[data-aviso-pessoal]');
        const atualizarAviso = () => {
          const escopo = form.elements.escopo.value;
          const pessoais = [...form.querySelectorAll('input[name="contas"]:checked')]
            .filter((x) => x.closest('[data-inv-dono]').dataset.invDono !== 'casal');
          aviso.textContent = escopo === 'casal' && pessoais.length
            ? `${plural(pessoais.length, 'investimento pessoal entra', 'investimentos pessoais entram')} nesta meta: o outro verá o nome e o saldo, mais nada.`
            : '';
        };
        form.addEventListener('change', atualizarAviso);
        atualizarAviso();
        const excluir = painel.querySelector('[data-excluir]');
        if (excluir) {
          excluir.addEventListener('click', async () => {
            const ok = await ui.confirmar({ titulo: 'Excluir meta?', mensagem: `"${e.nome}" sai das metas. Os investimentos continuam como estão.`, rotulo: 'Excluir', perigo: true });
            if (!ok) return;
            const usada = store.transacoes().some((t) => t.entidadeId === e.id);
            if (usada) store.salvarEntidade(Object.assign({}, e, { meta: null })); // continua como caixinha no Financeiro
            else store.removerEntidade(e.id);
            fechar();
            ctx.toast('Meta excluída.');
            redesenhar();
          });
        }
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const nome = String(form.elements.nome.value || '').trim();
          const alvo = Math.abs(util.lerValor(form.elements.alvo.value) || 0);
          if (!nome || !alvo) { ctx.toast('Dê um nome e um valor para a meta.'); return; }
          const escolhidas = [...form.querySelectorAll('input[name="contas"]:checked')].map((x) => x.value);
          const contas = escolhidas.concat(doOutro.map((p) => p.contaId));
          const ordem = nova ? metas().reduce((mx, x) => Math.max(mx, x.meta.ordem), 0) + 1 : m.ordem;
          const parciais = {};
          contas.forEach((id) => { parciais[id] = m.parciais[id] || {}; });
          store.salvarEntidade({
            id: e ? e.id : undefined,
            nome,
            tipo: 'caixinha',
            escopo: form.elements.escopo.value,
            meta: { alvo, prazo: form.elements.prazo.value || null, ordem, contas, parciais },
          });
          store.atualizarParciaisMetas();
          fechar();
          ctx.toast(nova ? `Meta "${nome}" criada.` : 'Meta salva.');
          redesenhar();
        });
      },
    });
  }

  /** Troca a ordem de duas metas vizinhas (a de cima é a que vale "agora"). */
  function moverMeta(id, passo) {
    const lista = metas();
    const i = lista.findIndex((x) => x.id === id);
    const j = i + passo;
    if (i < 0 || j < 0 || j >= lista.length) return;
    store.emLote(() => {
      lista.forEach((x, k) => {
        const ordem = k === i ? j + 1 : k === j ? i + 1 : k + 1;
        if (x.meta.ordem !== ordem) store.salvarEntidade(Object.assign({}, x, { meta: Object.assign({}, x.meta, { ordem }) }));
      });
    });
    redesenhar();
  }

  /* ------------------------------------------------------------------------
     EVENTOS
     ------------------------------------------------------------------------ */
  function aoClicar(e) {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo || !raiz.contains(alvo)) return;
    const { acao, id, valor } = alvo.dataset;
    const c = id ? store.conta(id) : null;
    switch (acao) {
      case 'novo': abrirForm(null); break;
      case 'detalhe': if (c) abrirDetalhe(c); break;
      case 'aporte': if (c) abrirMovimento(c, 'aporte'); break;
      case 'resgate': if (c) abrirMovimento(c, 'resgate'); break;
      case 'saldo': if (c) abrirSaldo(c); break;
      case 'meses': estado.meses = Number(valor) || 6; render(false); break;
      case 'nova-meta': abrirMeta(null); break;
      case 'editar-meta': { const e = store.entidade(id); if (e) abrirMeta(e); break; }
      case 'meta-subir': moverMeta(id, -1); break;
      case 'meta-descer': moverMeta(id, 1); break;
      default: break;
    }
  }

  // Outro membro mudou algo pela nuvem → redesenha se a tela estiver aberta
  store.aoMudar(() => { if (estaNaTela() && !document.querySelector('.hc-modal-backdrop')) render(false); });

  HC.investimentos = {
    montar(contexto) {
      ctx = contexto;
      store.atualizarParciaisMetas(); // saldo novo dos meus investimentos nas metas do casal
      render(true);
    },
    _movimentos: movimentos,
  };
})();
