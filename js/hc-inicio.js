/* ==========================================================================
   HOME CENTER — INÍCIO (painel principal)
   --------------------------------------------------------------------------
   Junta o mais importante dos módulos numa tela só:
     • Balanço geral (contas + investimentos − cartões) com gráfico por período
     • Meus cartões (fatura do mês) e últimos lançamentos
     • Lista de compras (marcar comprado e adicionar rápido)
     • Investimentos (evolução de 6 meses, de quem é, meta atual)
     • Próximos vencimentos (documentos do Cofre e contas a pagar)
   Depende de: js/hc-core.js (HC.util, HC.store, HC.ui)
   ========================================================================== */
(function () {
  'use strict';

  const HC = window.HC;
  if (!HC || !HC.store) {
    console.warn('Home Center: carregue js/hc-core.js antes de js/hc-inicio.js.');
    return;
  }
  const { util, store, ui } = HC;
  const esc = util.esc;
  const brl = util.brl;

  const PERIODOS = [
    { id: '1a', nome: '1 ano', dias: 364, passo: 7 },
    { id: '6m', nome: '6 meses', dias: 182, passo: 7 },
    { id: '3m', nome: '3 meses', dias: 91, passo: 3 },
    { id: '1m', nome: '1 mês', dias: 30, passo: 1 },
  ];
  const estado = { periodo: '6m', cartao: null };
  let ctx = null;
  let raiz = null;
  let serie = []; // pontos do gráfico do balanço (para o toque/hover)

  /* ------------------------------------------------------------------------
     AUXILIARES
     ------------------------------------------------------------------------ */
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const nomePerfil = (k) => (k === 'casal' ? 'Casal' : ctx.nomePerfil(k));
  const corDono = (k) => (k === 'casal' ? 'var(--hc-accent)' : ctx.corPerfil(k));
  const estaNaTela = () => Boolean(raiz && document.contains(raiz));
  const mesCurto = (m) => util.nomeMes(m).split(' ')[0].slice(0, 3).toLowerCase();
  const sinalBrl = (c) => `${c < 0 ? '−' : ''}${brl(Math.abs(c))}`;
  const ultimoDia = (mes) => util.addDias(`${util.addMeses(mes, 1)}-01`, -1);

  /** R$ 12,3 mil · R$ 1,2 mi (eixo do gráfico). */
  function curto(c) {
    const v = c / 100;
    const a = Math.abs(v);
    const s = v < 0 ? '−' : '';
    if (a >= 1e6) return `${s}R$ ${(a / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
    if (a >= 1e3) return `${s}R$ ${(a / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
    return `${s}R$ ${Math.round(a)}`;
  }

  function corCartao(c) {
    if (HC.financeiro && HC.financeiro.corCartao) return HC.financeiro.corCartao(c);
    return ['#3b82f6', '#1e3a8a'];
  }

  /** Fatura do mês de um cartão (o que foi lançado com data no mês, menos estornos). */
  function faturaDoMes(cartaoId, mes) {
    return Math.max(0, store.transacoesVisiveis(ctx.perfil)
      .filter((t) => t.contaId === cartaoId && t.data.startsWith(mes) && t.tipo !== 'transferencia')
      .reduce((s, t) => s + (t.tipo === 'despesa' ? t.valor : -t.valor), 0));
  }

  /** Curva suave passando pelos pontos (x,y já em pixels do viewBox). */
  function caminho(pts) {
    if (!pts.length) return '';
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i += 1) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const mx = (x0 + x1) / 2;
      d += ` C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
    }
    return d;
  }

  /* ------------------------------------------------------------------------
     BALANÇO GERAL
     ------------------------------------------------------------------------ */
  function htmlBalanco() {
    const contas = store.contasVisiveis(ctx.perfil);
    const hoje = util.hoje();
    const per = PERIODOS.find((p) => p.id === estado.periodo) || PERIODOS[1];
    const datas = [];
    for (let k = per.dias; k > 0; k -= per.passo) datas.push(util.addDias(hoje, -k));
    datas.push(hoje);
    serie = datas.map((d) => ({ d, v: contas.reduce((s, c) => s + store.saldoContaAte(c.id, d), 0) }));

    const grupo = (f) => contas.filter(f).reduce((s, c) => s + store.saldoConta(c.id), 0);
    const emContas = grupo((c) => !['cartao', 'investimento'].includes(c.tipo));
    const investido = grupo((c) => c.tipo === 'investimento');
    const cartoes = grupo((c) => c.tipo === 'cartao');
    const atual = emContas + investido + cartoes;
    const inicio = serie[0].v;
    const delta = atual - inicio;
    const pct = inicio ? (delta / Math.abs(inicio)) * 100 : 0;

    // Geometria do gráfico (viewBox 600 × 200, esticado na largura)
    const W = 600;
    const H = 200;
    const vals = serie.map((p) => p.v);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (max === min) { max += 10000; min -= 10000; }
    const folga = (max - min) * 0.12;
    min -= folga; max += folga;
    const y = (v) => H - ((v - min) / (max - min)) * H;
    const x = (i) => (serie.length > 1 ? (i / (serie.length - 1)) * W : W / 2);
    const pts = serie.map((p, i) => [x(i), y(p.v)]);
    serie.forEach((p, i) => { p.x = pts[i][0] / W; p.y = pts[i][1] / H; });
    const linha = caminho(pts);
    const area = `${linha} L${W},${H} L0,${H} Z`;
    const zero = min < 0 && max > 0 ? y(0) : null;

    // Rótulos do eixo X: inícios de mês (ou semanas no período de 1 mês)
    const rotulos = [];
    if (per.id === '1m') {
      serie.forEach((p, i) => { if (i % 7 === 0 || i === serie.length - 1) rotulos.push({ x: p.x, t: util.fmtData(p.d).slice(0, 5) }); });
    } else {
      let ultimo = '';
      serie.forEach((p) => {
        const m = p.d.slice(0, 7);
        if (m !== ultimo) { if (ultimo) rotulos.push({ x: p.x, t: mesCurto(m) }); ultimo = m; }
      });
    }
    const passoRot = Math.ceil(rotulos.length / 7);
    const rotX = rotulos.filter((_, i) => i % passoRot === 0);
    const ticks = [max - folga, (max + min) / 2, min + folga];

    return `
      <section class="hc-panel hc-ini-balanco p-5 sm:p-6 min-w-0">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-sm font-medium text-white/70">Balanço geral</h2>
            <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 mt-1">
              <span class="hc-money text-2xl sm:text-3xl font-bold text-white tracking-tight">${sinalBrl(atual)}</span>
              ${serie.length > 1 && delta ? `<span class="text-xs font-semibold ${delta > 0 ? 'text-emerald-300' : 'text-rose-300'}">${delta > 0 ? '↑' : '↓'} ${Math.abs(pct).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% <span class="hc-money font-normal text-white/45">(${delta > 0 ? '+' : '−'}${brl(Math.abs(delta))})</span></span>` : ''}
            </div>
          </div>
          <div class="hc-ini-periodos" role="tablist" aria-label="Período do gráfico">
            ${PERIODOS.map((p) => `<button type="button" role="tab" class="${p.id === per.id ? 'is-on' : ''}" aria-selected="${p.id === per.id}" data-ini="periodo" data-valor="${p.id}">${p.nome}</button>`).join('')}
          </div>
        </div>

        <div class="hc-ini-grafico mt-4" data-ini-grafico>
          <div class="hc-ini-plot">
            <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="hc-ini-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="var(--hc-accent)" stop-opacity="0.45"/>
                  <stop offset="100%" stop-color="var(--hc-accent)" stop-opacity="0"/>
                </linearGradient>
              </defs>
              ${[0.25, 0.5, 0.75].map((f) => `<line x1="0" x2="${W}" y1="${H * f}" y2="${H * f}" class="hc-ini-guia"/>`).join('')}
              ${zero !== null ? `<line x1="0" x2="${W}" y1="${zero.toFixed(1)}" y2="${zero.toFixed(1)}" class="hc-ini-zero"/>` : ''}
              <path d="${area}" fill="url(#hc-ini-grad)"/>
              <path d="${linha}" class="hc-ini-linha"/>
            </svg>
            <span class="hc-ini-ponto" data-ini-ponto style="left:100%;top:${(serie[serie.length - 1].y * 100).toFixed(2)}%"></span>
            <span class="hc-ini-dica" data-ini-dica hidden></span>
          </div>
          <div class="hc-ini-eixo-y" aria-hidden="true">${ticks.map((t) => `<span class="hc-money" style="top:${(y(t) / H * 100).toFixed(2)}%">${curto(t)}</span>`).join('')}</div>
          <div class="hc-ini-eixo-x" aria-hidden="true">${rotX.map((r) => `<span style="left:${(r.x * 100).toFixed(2)}%">${esc(r.t)}</span>`).join('')}</div>
        </div>

        <div class="flex flex-wrap gap-x-5 gap-y-2 mt-5 text-[11.5px]">
          <span class="inline-flex items-center gap-1.5 text-white/55"><span class="hc-ini-bola" style="background:var(--hc-accent)"></span>Contas <b class="hc-money font-semibold text-white">${sinalBrl(emContas)}</b></span>
          <span class="inline-flex items-center gap-1.5 text-white/55"><span class="hc-ini-bola" style="background:#34d399"></span>Investimentos <b class="hc-money font-semibold text-white">${brl(investido)}</b></span>
          <span class="inline-flex items-center gap-1.5 text-white/55"><span class="hc-ini-bola" style="background:#fb7185"></span>Cartões a pagar <b class="hc-money font-semibold text-white">${brl(Math.max(0, -cartoes))}</b></span>
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------------
     MEUS CARTÕES + ÚLTIMOS LANÇAMENTOS
     ------------------------------------------------------------------------ */
  function htmlCartoes() {
    const mes = util.mesAtual();
    const cartoes = store.contasVisiveis(ctx.perfil).filter((c) => c.tipo === 'cartao');
    if (estado.cartao && !cartoes.some((c) => c.id === estado.cartao)) estado.cartao = null;
    const frente = cartoes.find((c) => c.id === estado.cartao) || cartoes[0];
    const atras = cartoes.filter((c) => c !== frente).slice(0, 2);

    const pilha = frente ? `
      <div class="hc-ini-pilha" style="--atras:${atras.length}">
        ${atras.map((c, i) => {
          const [c1, c2] = corCartao(c);
          return `<button type="button" class="hc-ini-cartao is-atras" style="--c1:${c1};--c2:${c2};--i:${atras.length - i}" data-ini="cartao" data-valor="${esc(c.id)}" aria-label="Mostrar ${esc(c.nome)}">
            <span class="text-[11px] font-semibold truncate">${esc(c.nome)}</span>
            <span class="hc-money text-[11px] opacity-80">${brl(faturaDoMes(c.id, mes))}</span>
          </button>`;
        }).join('')}
        ${(() => {
          const [c1, c2] = corCartao(frente);
          return `<button type="button" class="hc-ini-cartao is-frente" style="--c1:${c1};--c2:${c2}" data-ini="ir" data-valor="financeiro:cartoes" aria-label="Abrir a fatura de ${esc(frente.nome)}">
            <span class="flex items-start justify-between gap-2">
              <span class="min-w-0">
                <span class="block text-[15px] font-bold tracking-tight truncate">${esc(frente.nome)}</span>
                <span class="block text-[11px] opacity-75">${esc(nomePerfil(frente.dono))}</span>
              </span>
              <span class="hc-ini-chip-cartao" aria-hidden="true"></span>
            </span>
            <span class="block mt-auto">
              <span class="block text-[11px] opacity-75">Fatura de ${esc(util.nomeMes(mes).split(' ')[0].toLowerCase())}</span>
              <span class="hc-money block text-xl font-bold tracking-tight">${brl(faturaDoMes(frente.id, mes))}</span>
            </span>
          </button>`;
        })()}
      </div>` : `
      <div class="p-4 rounded-2xl bg-white/[0.03] border border-dashed border-white/[0.12] text-center">
        <p class="text-xs text-white/70">Nenhum cartão cadastrado.</p>
        <p class="text-[11px] text-white/45 mt-1">Cadastre em Financeiro → Contas e cadastros.</p>
      </div>`;

    const recentes = store.transacoesVisiveis(ctx.perfil)
      .filter((t) => t.data <= util.hoje())
      .sort((a, b) => b.data.localeCompare(a.data) || String(b.criadoEm).localeCompare(String(a.criadoEm)))
      .slice(0, 4);
    const linha = (t) => {
      const transf = t.tipo === 'transferencia';
      const conta = store.conta(t.contaId);
      const icone = t.tipo === 'receita' ? 'entrada' : transf ? 'transf' : 'saida';
      const cor = t.tipo === 'receita' ? 'text-emerald-300' : transf ? 'text-white/70' : 'text-white';
      const sub = transf ? 'Transferência' : store.nomeCategoria(t.categoria);
      return `
        <button type="button" class="hc-ini-tx" data-ini="ir" data-valor="financeiro:lancamentos">
          <span class="hc-ini-tx-ico ${t.tipo === 'receita' ? 'is-entrada' : ''}">${ui.icone(icone, 'w-4 h-4')}</span>
          <span class="min-w-0 flex-1 text-left">
            <span class="block text-[13px] font-medium text-white truncate">${esc(t.descricao || sub)}</span>
            <span class="block text-[11px] text-white/45 truncate">${esc(util.fmtData(t.data).slice(0, 5))} · ${esc(sub)}${conta ? ` · ${esc(conta.nome)}` : ''}</span>
          </span>
          <span class="hc-money text-[13px] font-semibold shrink-0 ${cor}">${t.tipo === 'receita' ? '+' : transf ? '' : '−'}${brl(t.valor)}</span>
        </button>`;
    };

    return `
      <section class="hc-panel hc-ini-cartoes p-5 sm:p-6 min-w-0 flex flex-col">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-semibold text-white">Meus cartões</h2>
          ${cartoes.length ? `<span class="text-[11px] text-white/45">${plural(cartoes.length, 'cartão', 'cartões')}</span>` : ''}
        </div>
        <div class="mt-4">${pilha}</div>
        <div class="grid grid-cols-2 gap-2 mt-4">
          <button type="button" class="hc-btn hc-btn-sm justify-center" data-ini="ir" data-valor="financeiro:lancamentos">${ui.icone('mais', 'w-3.5 h-3.5')} Lançar</button>
          <button type="button" class="hc-btn hc-btn-accent hc-btn-sm justify-center" data-ini="ir" data-valor="financeiro:cartoes">${ui.icone('cartao', 'w-3.5 h-3.5')} Ver faturas</button>
        </div>
        <div class="flex items-center justify-between gap-2 mt-6 mb-1">
          <h3 class="text-sm font-semibold text-white">Últimos lançamentos</h3>
          <button type="button" class="text-[11px] text-white/55 hover:text-white" data-ini="ir" data-valor="financeiro:lancamentos">Ver todos</button>
        </div>
        <div class="space-y-1.5">
          ${recentes.length ? recentes.map(linha).join('') : '<p class="text-xs text-white/50 py-3">Nenhum lançamento ainda.</p>'}
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------------
     LISTA DE COMPRAS
     ------------------------------------------------------------------------ */
  function htmlCompras() {
    const pendentes = store.lista(ctx.perfil)
      .filter((x) => !x.comprado)
      .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
    const mostrar = pendentes.slice(0, 6);
    return `
      <section class="hc-panel p-5 sm:p-6 min-w-0 flex flex-col">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-sm font-semibold text-white">Lista de compras</h2>
            <p class="text-[11px] text-white/50">${pendentes.length ? `${plural(pendentes.length, 'item', 'itens')} para comprar` : 'Tudo comprado por aqui'}</p>
          </div>
          <span class="hc-ini-selo">${ui.icone('carrinho', 'w-4 h-4')}</span>
        </div>
        <form class="flex gap-2 mt-4" data-ini-add>
          <input name="item" class="hc-field !py-2 flex-1 min-w-0" autocomplete="off" maxlength="80" placeholder="Adicionar item" aria-label="Adicionar item à lista">
          <button type="submit" class="hc-btn hc-btn-accent hc-btn-sm shrink-0" aria-label="Adicionar">${ui.icone('mais', 'w-3.5 h-3.5')}</button>
        </form>
        <div class="mt-3 space-y-1 flex-1">
          ${mostrar.map((it) => `
            <label class="hc-ini-item">
              <input type="checkbox" class="hc-check" data-ini-comprar="${esc(it.id)}" aria-label="Marcar ${esc(it.nome)} como comprado">
              <span class="min-w-0 flex-1 text-[13px] text-white truncate">${esc(it.nome)}</span>
              ${it.qtd ? `<span class="text-[11px] text-white/45 shrink-0">${esc(it.qtd)}</span>` : ''}
            </label>`).join('')}
          ${pendentes.length > mostrar.length ? `<p class="text-[11px] text-white/45 px-2 pt-1">e mais ${plural(pendentes.length - mostrar.length, 'item', 'itens')}</p>` : ''}
        </div>
        <button type="button" class="w-full mt-4 py-2.5 rounded-xl bg-white/[0.06] border border-white/12 hover:border-white/30 text-xs font-medium text-white/90 transition-colors" data-ini="ir" data-valor="compras">Abrir lista completa</button>
      </section>`;
  }

  /* ------------------------------------------------------------------------
     INVESTIMENTOS
     ------------------------------------------------------------------------ */
  function htmlInvestimentos() {
    const lista = store.investimentos ? store.investimentos(ctx.perfil) : [];
    const atual = util.mesAtual();
    const meses = [];
    for (let k = 5; k >= 0; k -= 1) {
      const m = util.addMeses(atual, -k);
      const fim = m === atual ? util.hoje() : ultimoDia(m);
      meses.push({ m, v: lista.reduce((s, c) => s + store.saldoContaAte(c.id, fim), 0) });
    }
    const total = meses[meses.length - 1].v;
    const antes = meses[meses.length - 2].v;
    const delta = total - antes;
    const pct = antes ? (delta / Math.abs(antes)) * 100 : 0;
    const maxV = Math.max(1, ...meses.map((x) => x.v));

    const porDono = {};
    lista.forEach((c) => { porDono[c.dono] = (porDono[c.dono] || 0) + store.saldoConta(c.id); });
    const donos = Object.entries(porDono).filter(([, v]) => v);

    const metas = store.metas ? store.metas(ctx.perfil) : [];
    const meta = metas.map((e) => {
      const feito = store.partesMeta(e).reduce((s, p) => s + Math.max(0, p.saldo), 0);
      return { e, feito, pct: e.meta.alvo ? Math.min(100, (feito / e.meta.alvo) * 100) : 0 };
    }).find((x) => x.pct < 100);

    if (!lista.length && !meta) {
      return `
        <section class="hc-panel p-5 sm:p-6 min-w-0 flex flex-col">
          <h2 class="text-sm font-semibold text-white">Investimentos</h2>
          <div class="mt-4 p-4 rounded-2xl bg-white/[0.03] border border-dashed border-white/[0.12] text-center flex-1 flex flex-col justify-center">
            <p class="text-xs text-white/70">Nenhum investimento ainda.</p>
            <p class="text-[11px] text-white/45 mt-1">Cadastre caixinhas, CDB e Tesouro para ver a evolução aqui.</p>
          </div>
          <button type="button" class="w-full mt-4 py-2.5 rounded-xl bg-white/[0.06] border border-white/12 hover:border-white/30 text-xs font-medium text-white/90" data-ini="ir" data-valor="investimentos">Abrir Investimentos</button>
        </section>`;
    }

    return `
      <section class="hc-panel p-5 sm:p-6 min-w-0 flex flex-col">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <h2 class="text-sm font-semibold text-white">Investimentos</h2>
            <div class="flex flex-wrap items-baseline gap-x-2 mt-0.5">
              <span class="hc-money text-lg font-bold text-white">${brl(total)}</span>
              ${delta ? `<span class="text-[11px] font-semibold ${delta > 0 ? 'text-emerald-300' : 'text-rose-300'}">${delta > 0 ? '↑' : '↓'} ${Math.abs(pct).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% no mês</span>` : ''}
            </div>
          </div>
          <button type="button" class="text-[11px] text-white/55 hover:text-white shrink-0" data-ini="ir" data-valor="investimentos">Ver tudo</button>
        </div>
        <div class="hc-ini-barras mt-4" aria-label="Saldo investido nos últimos 6 meses">
          ${meses.map((x) => {
            const h = Math.max(4, Math.round((x.v / maxV) * 82));
            const agora = x.m === atual;
            return `
              <div class="hc-ini-barra-col">
                <span class="hc-ini-barra-trilho">
                  <span class="hc-money hc-ini-barra-val ${agora ? 'is-agora' : ''}">${curto(x.v)}</span>
                  <span class="hc-ini-barra ${agora ? 'is-agora' : ''}" style="height:${h}%"></span>
                </span>
                <span class="hc-ini-barra-mes">${esc(mesCurto(x.m))}</span>
              </div>`;
          }).join('')}
        </div>
        ${donos.length > 1 ? `
          <div class="flex flex-wrap gap-x-4 gap-y-1.5 mt-3 text-[11px]">
            ${donos.map(([k, v]) => `<span class="inline-flex items-center gap-1.5 text-white/55"><span class="hc-ini-bola" style="background:${corDono(k)}"></span>${esc(nomePerfil(k))} <b class="hc-money font-semibold text-white">${brl(v)}</b></span>`).join('')}
          </div>` : ''}
        ${meta ? `
          <button type="button" class="mt-4 text-left p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/20" data-ini="ir" data-valor="investimentos">
            <span class="flex items-center justify-between gap-2 text-[11.5px]">
              <span class="text-white/60 truncate">Meta atual · <b class="text-white font-semibold">${esc(meta.e.nome)}</b></span>
              <span class="hc-accent-text font-semibold shrink-0">${Math.floor(meta.pct)}%</span>
            </span>
            <span class="block h-1.5 rounded-full bg-white/10 mt-2 overflow-hidden"><span class="block h-full rounded-full" style="width:${meta.pct.toFixed(1)}%;background:var(--hc-accent)"></span></span>
            <span class="block text-[11px] text-white/45 mt-1.5"><span class="hc-money">${brl(meta.feito)}</span> de <span class="hc-money">${brl(meta.e.meta.alvo)}</span></span>
          </button>` : ''}
      </section>`;
  }

  /* ------------------------------------------------------------------------
     PRÓXIMOS VENCIMENTOS
     ------------------------------------------------------------------------ */
  function itensVencimento() {
    const hoje = util.hoje();
    const itens = [];
    // Documentos com validade (Cofre): IPVA, CNH, seguro, garantia, contrato...
    (store.radar ? store.radar(ctx.perfil) : []).forEach(({ doc, situacao }) => {
      if (situacao.chave === 'ok' && situacao.dias > 90) return;
      const tipo = HC.TIPOS_DOCUMENTO.find((t) => t.id === doc.tipo) || {};
      const ent = doc.entidadeId ? store.entidade(doc.entidadeId) : null;
      itens.push({
        titulo: doc.titulo, sub: `${tipo.nome || 'Documento'}${ent ? ` · ${ent.nome}` : ''}`, icone: tipo.icone || 'arquivo',
        dias: situacao.dias, data: doc.validade, modulo: 'cofre', valor: null,
      });
    });
    // Contas a pagar lançadas como pendentes (boletos, aluguel, condomínio...)
    store.transacoesVisiveis(ctx.perfil).forEach((t) => {
      if (t.tipo !== 'despesa' || t.status !== 'pendente') return;
      const conta = store.conta(t.contaId);
      if (conta && conta.tipo === 'cartao') return; // compra no cartão entra na fatura
      const dias = util.diffDias(t.data, hoje);
      if (dias < -30 || dias > 20) return;
      itens.push({
        titulo: t.descricao || store.nomeCategoria(t.categoria), sub: `Conta a pagar · ${store.nomeCategoria(t.categoria)}`, icone: 'recibo',
        dias, data: t.data, modulo: 'financeiro:lancamentos', valor: t.valor,
      });
    });
    return itens.sort((a, b) => a.dias - b.dias).slice(0, 8);
  }

  function htmlVencimentos() {
    const itens = itensVencimento();
    const quando = (d) => (d < 0 ? `venceu há ${plural(-d, 'dia', 'dias')}` : d === 0 ? 'vence hoje' : d === 1 ? 'vence amanhã' : `em ${d} dias`);
    const nivel = (d) => (d < 0 ? 'is-vencido' : d <= 15 ? 'is-proximo' : '');
    const alertas = itens.filter((x) => x.dias <= 15).length;
    return `
      <section class="hc-panel p-5 sm:p-6 min-w-0">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-white">Próximos vencimentos</h2>
            <p class="text-[11px] text-white/50">Documentos do Cofre (IPVA, CNH, seguros, garantias) e contas a pagar</p>
          </div>
          ${alertas ? `<span class="hc-chip ${itens.some((x) => x.dias < 0) ? 'text-rose-300' : 'text-amber-300'}">${plural(alertas, 'alerta', 'alertas')}</span>` : (itens.length ? '<span class="hc-chip hc-chip-ok">Em dia</span>' : '')}
        </div>
        ${itens.length ? `
          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 mt-4">
            ${itens.map((x) => `
              <button type="button" class="hc-ini-venc ${nivel(x.dias)}" data-ini="ir" data-valor="${esc(x.modulo)}">
                <span class="hc-ini-venc-ico">${ui.icone(x.icone, 'w-4 h-4')}</span>
                <span class="min-w-0 flex-1 text-left">
                  <span class="block text-[13px] font-medium text-white truncate">${esc(x.titulo)}</span>
                  <span class="block text-[11px] text-white/45 truncate">${esc(x.sub)}</span>
                  <span class="flex items-center justify-between gap-2 mt-1.5">
                    <span class="hc-ini-venc-dias">${esc(quando(x.dias))}</span>
                    ${x.valor ? `<span class="hc-money text-[12px] font-semibold text-white shrink-0">${brl(x.valor)}</span>` : `<span class="text-[11px] text-white/40 shrink-0">${esc(util.fmtData(x.data))}</span>`}
                  </span>
                </span>
              </button>`).join('')}
          </div>` : `
          <div class="mt-4 p-4 rounded-2xl bg-white/[0.03] border border-dashed border-white/[0.12] text-center">
            <p class="text-xs text-white/70">Nada vencendo nos próximos dias.</p>
            <p class="text-[11px] text-white/45 mt-1">Guarde CNH, CRLV/IPVA, seguros e garantias no Cofre com a validade para aparecerem aqui.</p>
          </div>`}
      </section>`;
  }

  /* ------------------------------------------------------------------------
     RENDER E EVENTOS
     ------------------------------------------------------------------------ */
  function render() {
    ctx.viewport.innerHTML = `
      <div class="module-enter hc-ini">
        <div class="hc-ini-a">${htmlBalanco()}</div>
        <div class="hc-ini-b">${htmlCartoes()}</div>
        <div class="hc-ini-c">${htmlCompras()}</div>
        <div class="hc-ini-d">${htmlInvestimentos()}</div>
        <div class="hc-ini-e">${htmlVencimentos()}</div>
      </div>`;
    raiz = ctx.viewport.querySelector('.hc-ini');
    raiz.addEventListener('click', aoClicar);
    raiz.addEventListener('change', aoMarcar);
    raiz.addEventListener('submit', aoAdicionar);
    ligarGrafico();
  }

  /** Toque ou mouse sobre o gráfico: mostra data e saldo do ponto mais próximo. */
  function ligarGrafico() {
    const box = raiz.querySelector('[data-ini-grafico] .hc-ini-plot');
    if (!box || !serie.length) return;
    const ponto = box.querySelector('[data-ini-ponto]');
    const dica = box.querySelector('[data-ini-dica]');
    const mostrar = (ev) => {
      const r = box.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      let melhor = serie[0];
      serie.forEach((p) => { if (Math.abs(p.x - f) < Math.abs(melhor.x - f)) melhor = p; });
      ponto.style.left = `${(melhor.x * 100).toFixed(2)}%`;
      ponto.style.top = `${(melhor.y * 100).toFixed(2)}%`;
      dica.hidden = false;
      dica.innerHTML = `<span class="block text-[10px] text-white/55">${esc(util.fmtData(melhor.d))}</span><span class="hc-money block text-[12px] font-semibold text-white">${sinalBrl(melhor.v)}</span>`;
      dica.style.left = `${Math.min(84, Math.max(16, melhor.x * 100)).toFixed(2)}%`;
      dica.style.top = `${(melhor.y * 100).toFixed(2)}%`;
    };
    const esconder = () => {
      const ult = serie[serie.length - 1];
      dica.hidden = true;
      ponto.style.left = `${(ult.x * 100).toFixed(2)}%`;
      ponto.style.top = `${(ult.y * 100).toFixed(2)}%`;
    };
    box.addEventListener('pointermove', mostrar);
    box.addEventListener('pointerdown', mostrar);
    box.addEventListener('pointerleave', esconder);
  }

  function aoClicar(e) {
    const el = e.target.closest('[data-ini]');
    if (!el) return;
    const v = el.dataset.valor;
    switch (el.dataset.ini) {
      case 'periodo': estado.periodo = v; render(); break;
      case 'cartao': estado.cartao = v; render(); break;
      case 'ir': {
        const [modulo, aba] = String(v).split(':');
        if (aba && modulo === 'financeiro' && HC.financeiro && HC.financeiro.abrirAba) HC.financeiro.abrirAba(aba);
        ctx.irPara(modulo);
        break;
      }
      default: break;
    }
  }

  function aoMarcar(e) {
    const id = e.target.dataset && e.target.dataset.iniComprar;
    if (!id) return;
    const it = store.lista(ctx.perfil).find((x) => x.id === id);
    if (!it) return;
    e.target.closest('.hc-ini-item').classList.add('is-feito');
    setTimeout(() => {
      store.salvarItemLista(Object.assign({}, it, { comprado: true }));
      ctx.toast(`${it.nome} comprado.`);
    }, 260);
  }

  function aoAdicionar(e) {
    if (!e.target.matches('[data-ini-add]')) return;
    e.preventDefault();
    const nome = String(e.target.elements.item.value || '').trim();
    if (!nome) return;
    e.target.elements.item.value = '';
    const existe = store.lista(ctx.perfil).find((x) => util.norm(x.nome) === util.norm(nome));
    const categoria = HC.compras && HC.compras.categoriaDe ? HC.compras.categoriaDe(nome) : 'outros';
    store.salvarItemLista(Object.assign({}, existe || {}, { nome, categoria: (existe && existe.categoria) || categoria, comprado: false, escopo: (existe && existe.escopo) || 'casal' }));
    ctx.toast(existe && !existe.comprado ? 'Esse item já estava na lista.' : `${nome} na lista.`);
    const campo = raiz && raiz.querySelector('[data-ini-add] [name="item"]');
    if (campo) campo.focus();
  }

  // Mudou algo (aqui ou pela nuvem) → redesenha se o Início estiver aberto
  store.aoMudar(() => {
    if (!estaNaTela() || document.querySelector('.hc-modal-backdrop')) return;
    const foco = document.activeElement;
    if (foco && raiz.contains(foco) && foco.name === 'item' && foco.value) return; // digitando um item
    render();
  });

  HC.inicio = {
    /** contexto: { viewport, perfil, nomePerfil(k), corPerfil(k), privado(), toast(msg), irPara(modulo) } */
    montar(contexto) {
      ctx = contexto;
      render();
    },
  };
})();
