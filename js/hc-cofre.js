/* ==========================================================================
   HOME CENTER — COFRE DE DOCUMENTOS (Onda 1 · Núcleo)
   --------------------------------------------------------------------------
   Camada de evidências do casal: cada documento (PDF/foto) tem tipo, escopo
   (quem vê), vínculo opcional com uma Entidade e/ou um lançamento do
   Financeiro, datas de emissão/validade e antecedência do aviso.
   O Radar de Vencimentos alimenta a barra lateral e o Início.

   Metadados → HC.store (documentos)  ·  Arquivos → HC.arquivos (IndexedDB)
   Depende de: js/hc-core.js (HC.util, HC.store, HC.arquivos, HC.ui)
   ========================================================================== */
(function () {
  'use strict';

  const HC = window.HC;
  if (!HC || !HC.store || !HC.arquivos) {
    console.warn('Home Center: carregue js/hc-core.js antes de js/hc-cofre.js.');
    return;
  }
  const { util, store, ui } = HC;
  const esc = util.esc;
  const brl = util.brl;

  const ACEITOS = 'application/pdf,image/*,.pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,.xls,.xlsx,.txt';
  const OPCOES_AVISO = [7, 15, 30, 60, 90, 180];

  const filtroVazio = () => ({ busca: '', tipo: '', entidade: '', situacao: '' });
  const estado = { filtro: filtroVazio(), destaque: null };

  let ctx = null;  // contexto do app shell (perfil ativo, toast, navegação)
  let raiz = null; // elemento raiz do módulo quando ele está na tela

  /* ------------------------------------------------------------------------
     AUXILIARES
     ------------------------------------------------------------------------ */
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const nomePerfil = (k) => (k === 'casal' ? 'Casal' : ctx.nomePerfil(k));
  const tipoDoc = (id) => HC.TIPOS_DOCUMENTO.find((t) => t.id === id) || HC.TIPOS_DOCUMENTO[HC.TIPOS_DOCUMENTO.length - 1];
  const opcao = (valor, texto, sel) => `<option value="${esc(valor)}"${String(valor) === String(sel) ? ' selected' : ''}>${esc(texto)}</option>`;
  const nomeSemExtensao = (nome) => String(nome || '').replace(/\.[^.]{1,5}$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const estaNaTela = () => Boolean(raiz && document.contains(raiz));
  const naNuvem = () => Boolean(store.slotSessao);

  function somarAnos(iso, anos) {
    const [y, m, d] = iso.split('-').map(Number);
    const alvo = `${y + anos}-${util.pad(m)}-${util.pad(d)}`;
    return util.validaISO(alvo) ? alvo : `${y + anos}-${util.pad(m)}-28`; // 29/02 → 28/02
  }

  function escoposPermitidos(atual) {
    return store.escoposPermitidos(ctx.perfil, atual).map((k) => [k, nomePerfil(k)]);
  }

  /** Documento pessoal e de saúde nascem privados quando se está num perfil individual. */
  function escopoPadrao(tipo) {
    if (ctx.perfil === 'casal') return 'casal';
    return tipo === 'identidade' || tipo === 'saude' ? ctx.perfil : 'casal';
  }

  /** Texto curto da situação no Radar ("Vence em 12 dias", "Vencido há 3 dias"...). */
  function textoSituacao(doc, situacao) {
    const s = situacao || store.situacaoDocumento(doc);
    if (s.chave === 'sem') return 'Sem validade';
    if (s.chave === 'vencido') return s.dias === -1 ? 'Venceu ontem' : `Vencido há ${-s.dias} dias`;
    if (s.dias === 0) return 'Vence hoje';
    if (s.dias === 1) return 'Vence amanhã';
    if (s.chave === 'proximo') return `Vence em ${s.dias} dias`;
    return `Válido até ${util.fmtData(doc.validade)}`;
  }

  const CLASSE_SITUACAO = { vencido: 'hc-chip-danger', proximo: 'hc-chip-warn', ok: 'hc-chip-ok', sem: '' };

  function htmlSituacao(doc, situacao) {
    const s = situacao || store.situacaoDocumento(doc);
    return `<span class="hc-chip ${CLASSE_SITUACAO[s.chave]}">${esc(textoSituacao(doc, s))}</span>`;
  }

  function htmlEscopo(k) {
    return `<span class="hc-escopo"><i style="background:${esc(ctx.corPerfil(k))}"></i>${esc(nomePerfil(k))}</span>`;
  }

  /* ------------------------------------------------------------------------
     ARQUIVOS (abrir, baixar, prévia)
     ------------------------------------------------------------------------ */
  const AVISO_SEM_ARQUIVO = 'Arquivo não encontrado. Restaure o backup do Cofre para trazê-lo de volta.';

  function abrirArquivo(doc) {
    if (!doc || !doc.arquivo) return;
    // A aba é aberta já no clique (antes da leitura assíncrona) para o navegador não bloquear
    const aba = window.open('', '_blank');
    HC.arquivos.obter(doc.arquivo.id).then((blob) => {
      if (!blob) {
        if (aba) aba.close();
        if (ctx) ctx.toast(AVISO_SEM_ARQUIVO);
        return;
      }
      const url = URL.createObjectURL(blob);
      if (aba) aba.location.href = url;
      else ui.baixarArquivo(doc.arquivo.nome, blob, doc.arquivo.mime);
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    }).catch((err) => {
      if (aba) aba.close();
      if (ctx) ctx.toast(`Não foi possível abrir o arquivo: ${err.message || err}`);
    });
  }

  function baixarArquivo(doc) {
    if (!doc || !doc.arquivo) return;
    HC.arquivos.obter(doc.arquivo.id).then((blob) => {
      if (!blob) { ctx.toast(AVISO_SEM_ARQUIVO); return; }
      ui.baixarArquivo(doc.arquivo.nome, blob, doc.arquivo.mime);
    }).catch((err) => ctx.toast(`Não foi possível baixar: ${err.message || err}`));
  }

  /* ------------------------------------------------------------------------
     RENDERIZAÇÃO DA TELA PRINCIPAL
     ------------------------------------------------------------------------ */
  function render(entrada) {
    const vp = ctx.viewport;
    const rolagem = vp.scrollTop;
    vp.innerHTML = `<div id="cofre-root" class="${entrada ? 'module-enter ' : ''}space-y-4">${store.documentosVisiveis(ctx.perfil).length ? htmlPrincipal() : htmlBoasVindas()}</div>`;
    raiz = vp.querySelector('#cofre-root');
    ligarEventos();
    vp.scrollTop = entrada ? 0 : rolagem;
    estado.destaque = null;
    preencherEspaco();
  }

  function htmlDropzone(grande) {
    return `
      <label class="hc-dropzone${grande ? '' : ' !py-5'}" data-dropzone>
        <input type="file" name="cofre-upload" accept="${ACEITOS}" multiple class="sr-only">
        <span class="hc-accent-text">${ui.icone('upload', grande ? 'w-7 h-7' : 'w-6 h-6')}</span>
        <span class="text-sm font-semibold text-white">Arraste PDFs ou fotos aqui, ou clique para escolher</span>
        <span class="text-[11px] text-white/50">Um documento por arquivo · até ${util.tamanhoArquivo(HC.arquivos.LIMITE_BYTES)} cada · ${naNuvem() ? 'guardados no armazenamento privado da família' : 'ficam só neste navegador'}</span>
      </label>`;
  }

  function htmlBoasVindas() {
    const passos = [
      ['Guarde o que importa', 'Apólices, garantias, CRLV, CNH, contratos, exames e comprovantes — PDF ou foto do celular.'],
      ['Vincule ao resto', 'Ligue o documento a uma entidade (carro, casa, pet) e ao lançamento do Financeiro que o pagou.'],
      ['Deixe o Radar avisar', 'Informe a validade e com quanta antecedência quer ser lembrado. Os alertas aparecem no Início e na barra lateral.'],
    ];
    return `
      <section class="hc-panel p-6 sm:p-8">
        <div class="max-w-2xl">
          <span class="hc-chip hc-chip-accent">Onda 1 · Núcleo</span>
          <h2 class="text-xl sm:text-2xl font-bold text-white mt-3 tracking-tight">O cofre de documentos do casal</h2>
          <p class="text-sm text-white/65 mt-2 leading-relaxed">Todo arquivo fica ligado a quem ele pertence e ao gasto que o originou, e o Radar de Vencimentos avisa antes de seguro, garantia ou CNH vencerem.</p>
        </div>
        <div class="mt-6">${htmlDropzone(true)}</div>
        <div class="flex flex-wrap gap-2.5 mt-4">
          <button type="button" class="hc-btn hc-btn-accent !py-2.5" data-acao="novo">${ui.icone('mais')} Cadastrar sem arquivo</button>
          <button type="button" class="hc-btn !py-2.5" data-acao="exemplo">Explorar com exemplos</button>
          <button type="button" class="hc-btn !py-2.5" data-acao="restaurar">${ui.icone('upload', 'w-3.5 h-3.5')} Restaurar backup do Cofre</button>
          <input type="file" id="cofre-backup-arquivo" accept=".json,application/json" class="sr-only" tabindex="-1">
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

  function htmlPrincipal() {
    return `${htmlKpis()}
      <div class="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <section class="hc-panel p-4 sm:p-5 xl:col-span-2">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 class="text-sm font-semibold text-white">Documentos</h2>
            <button type="button" class="hc-btn hc-btn-accent hc-btn-sm" data-acao="novo">${ui.icone('mais', 'w-3.5 h-3.5')} Novo documento</button>
          </div>
          ${htmlDropzone(false)}
          <div class="mt-4">${htmlFiltros()}</div>
          <div id="cofre-lista" class="mt-2">${htmlLista()}</div>
        </section>
        <aside class="space-y-4">
          ${htmlRadar()}
          ${htmlBackup()}
        </aside>
      </div>`;
  }

  function htmlKpis() {
    const docs = store.documentosVisiveis(ctx.perfil);
    const hoje = util.hoje();
    let vencidos = 0;
    let proximos = 0;
    let comValidade = 0;
    let bytes = 0;
    let comArquivo = 0;
    docs.forEach((d) => {
      const s = store.situacaoDocumento(d, hoje).chave;
      if (s === 'vencido') vencidos += 1;
      if (s === 'proximo') proximos += 1;
      if (s !== 'sem') comValidade += 1;
      if (d.arquivo) { comArquivo += 1; bytes += d.arquivo.tamanho; }
    });
    const card = (rotulo, valor, nota, acao) => `
      <${acao ? `button type="button" data-acao="filtrar-situacao" data-valor="${acao}"` : 'div'} class="hc-panel hc-panel-interactive p-4 sm:p-5 text-left${acao ? ' cursor-pointer' : ''}">
        <div class="text-xs text-white/55">${rotulo}</div>
        <div class="text-xl sm:text-2xl font-bold text-white mt-2 tracking-tight">${valor}</div>
        <div class="text-[11px] text-white/50 mt-1.5">${nota}</div>
      </${acao ? 'button' : 'div'}>`;
    return `
      <div class="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-3.5">
        ${card('Documentos guardados', String(docs.length), `${plural(comArquivo, 'com arquivo', 'com arquivo')} · ${plural(comValidade, 'com validade', 'com validade')}`)}
        ${card('Vencidos', `<span class="${vencidos ? 'text-rose-300' : ''}">${vencidos}</span>`, vencidos ? 'Renove ou atualize a validade' : 'Nada vencido', vencidos ? 'vencido' : '')}
        ${card('Vencem em breve', `<span class="${proximos ? 'text-amber-300' : ''}">${proximos}</span>`, 'Dentro da antecedência de aviso', proximos ? 'proximo' : '')}
        ${card('Espaço usado', util.tamanhoArquivo(bytes), '<span id="cofre-espaco">Calculando espaço do navegador…</span>')}
      </div>`;
  }

  function preencherEspaco() {
    HC.arquivos.espaco().then((e) => {
      const alvo = raiz && raiz.querySelector('#cofre-espaco');
      if (!alvo) return;
      alvo.textContent = naNuvem() ? 'Armazenamento privado da família'
        : e && e.quota ? `Navegador: ${util.tamanhoArquivo(e.usage)} de ${util.tamanhoArquivo(e.quota)}` : 'Arquivos neste navegador';
    }).catch(() => {});
  }

  function htmlFiltros() {
    const f = estado.filtro;
    const ents = store.entidadesVisiveis(ctx.perfil);
    const ativos = f.busca || f.tipo || f.entidade || f.situacao;
    return `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <label class="relative col-span-2 lg:col-span-1">
          <span class="sr-only">Buscar documentos</span>
          <span class="absolute left-3 top-1/2 -translate-y-1/2 text-white/40 pointer-events-none">${ui.icone('busca', 'w-3.5 h-3.5')}</span>
          <input type="search" name="f-busca" class="hc-field !pl-9" placeholder="Buscar título, número, nota…" value="${esc(f.busca)}" autocomplete="off">
        </label>
        <select name="f-tipo" class="hc-field" aria-label="Filtrar por tipo">
          <option value="">Todos os tipos</option>
          ${HC.TIPOS_DOCUMENTO.map((t) => opcao(t.id, t.nome, f.tipo)).join('')}
        </select>
        <select name="f-entidade" class="hc-field" aria-label="Filtrar por entidade">
          <option value="">Todas as entidades</option>
          ${ents.map((e) => opcao(e.id, e.nome, f.entidade)).join('')}
          ${opcao('__sem', 'Sem vínculo', f.entidade)}
        </select>
        <select name="f-situacao" class="hc-field" aria-label="Filtrar por situação">
          <option value="">Todas as situações</option>
          ${opcao('vencido', 'Vencidos', f.situacao)}
          ${opcao('proximo', 'Vencem em breve', f.situacao)}
          ${opcao('ok', 'Em dia', f.situacao)}
          ${opcao('sem', 'Sem validade', f.situacao)}
        </select>
      </div>
      ${ativos ? `<div class="mt-2"><button type="button" class="hc-btn hc-btn-sm" data-acao="limpar-filtros">${ui.icone('x', 'w-3 h-3')} Limpar filtros</button></div>` : ''}`;
  }

  function documentosFiltrados() {
    const f = estado.filtro;
    const busca = util.norm(f.busca);
    const hoje = util.hoje();
    return store.documentosVisiveis(ctx.perfil).filter((d) => {
      if (f.tipo && d.tipo !== f.tipo) return false;
      if (f.entidade === '__sem') { if (d.entidadeId) return false; }
      else if (f.entidade && d.entidadeId !== f.entidade) return false;
      if (f.situacao && store.situacaoDocumento(d, hoje).chave !== f.situacao) return false;
      if (busca) {
        const ent = d.entidadeId ? store.entidade(d.entidadeId) : null;
        const alvo = util.norm(`${d.titulo} ${d.numero} ${d.obs} ${tipoDoc(d.tipo).nome} ${ent ? ent.nome : ''} ${d.arquivo ? d.arquivo.nome : ''}`);
        if (!alvo.includes(busca)) return false;
      }
      return true;
    }).sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm)));
  }

  function htmlLista() {
    const lista = documentosFiltrados();
    if (!lista.length) {
      return `
        <div class="py-10 text-center">
          <p class="text-sm text-white/70">Nenhum documento com esses filtros.</p>
          <button type="button" class="hc-btn hc-btn-sm mt-3" data-acao="limpar-filtros">Limpar filtros</button>
        </div>`;
    }
    return lista.map(htmlLinha).join('');
  }

  function htmlLinha(d) {
    const tipo = tipoDoc(d.tipo);
    const ent = d.entidadeId ? store.entidade(d.entidadeId) : null;
    const tx = d.transacaoId ? store.transacao(d.transacaoId) : null;
    const partes = [esc(tipo.nome)];
    if (ent) partes.push(`<span class="text-white/70">${esc(ent.nome)}</span>`);
    if (tx) partes.push(`${ui.icone('elo', 'w-3 h-3 inline -mt-0.5')} ${esc(tx.descricao)}`);
    partes.push(d.arquivo ? `${ui.icone('clipe', 'w-3 h-3 inline -mt-0.5')} ${util.tamanhoArquivo(d.arquivo.tamanho)}` : 'sem arquivo');
    return `
      <div class="hc-row${estado.destaque === d.id ? ' is-novo' : ''}">
        <button type="button" class="hc-row-main" data-acao="editar" data-id="${esc(d.id)}">
          <span class="hc-row-ico">${ui.icone(tipo.icone)}</span>
          <span class="min-w-0 flex-1">
            <span class="block text-[13.5px] font-medium text-white truncate">${esc(d.titulo)}</span>
            <span class="block text-[11px] text-white/50 truncate">${partes.join(' · ')}</span>
          </span>
          <span class="hidden md:inline-flex shrink-0">${htmlEscopo(d.escopo)}</span>
          <span class="shrink-0">${htmlSituacao(d)}</span>
        </button>
        ${d.arquivo
          ? `<button type="button" class="hc-icon-btn shrink-0" data-acao="abrir" data-id="${esc(d.id)}" title="Abrir ${esc(d.arquivo.nome)}" aria-label="Abrir arquivo de ${esc(d.titulo)}">${ui.icone('olho')}</button>`
          : '<span class="w-9 shrink-0" aria-hidden="true"></span>'}
      </div>`;
  }

  function htmlRadar() {
    const lista = store.radar(ctx.perfil);
    const alertas = lista.filter((r) => r.situacao.chave === 'vencido' || r.situacao.chave === 'proximo');
    const depois = lista.filter((r) => r.situacao.chave === 'ok').slice(0, Math.max(0, 6 - alertas.length));
    const item = ({ doc, situacao }) => {
      const ent = doc.entidadeId ? store.entidade(doc.entidadeId) : null;
      const cor = situacao.chave === 'vencido' ? 'text-rose-300' : situacao.chave === 'proximo' ? 'text-amber-300' : 'text-white/60';
      return `
        <button type="button" class="w-full text-left p-3 rounded-2xl bg-white/[0.03] border border-white/[0.08] hover:border-white/25 transition-colors flex items-center justify-between gap-3" data-acao="editar" data-id="${esc(doc.id)}">
          <span class="min-w-0">
            <span class="block text-xs font-medium text-white truncate">${esc(doc.titulo)}</span>
            <span class="block text-[11px] text-white/45 truncate">${esc(tipoDoc(doc.tipo).nome)}${ent ? ` · ${esc(ent.nome)}` : ''} · ${util.fmtData(doc.validade)}</span>
          </span>
          <span class="text-[11px] font-semibold shrink-0 ${cor}">${esc(textoSituacao(doc, situacao))}</span>
        </button>`;
    };
    return `
      <section class="hc-panel p-5">
        <h2 class="text-sm font-semibold text-white">Radar de vencimentos</h2>
        <p class="text-[11px] text-white/50 mt-0.5 mb-3">${alertas.length ? `${plural(alertas.length, 'documento pede', 'documentos pedem')} atenção` : 'Nada vencendo dentro do prazo de aviso'}</p>
        <div class="space-y-2">
          ${alertas.map(item).join('')}
          ${depois.length ? `<p class="text-[10.5px] uppercase tracking-wider text-white/35 pt-2">Próximos</p>${depois.map(item).join('')}` : ''}
          ${!lista.length ? '<p class="text-xs text-white/50">Informe a validade dos documentos para acompanhar aqui.</p>' : ''}
        </div>
      </section>`;
  }

  function htmlBackup() {
    return `
      <section class="hc-panel p-5">
        <h2 class="text-sm font-semibold text-white">Backup do Cofre</h2>
        <p class="text-[11px] text-white/50 mt-0.5 leading-relaxed">${naNuvem()
          ? 'Os arquivos ficam no armazenamento privado da família. O backup baixa uma cópia de tudo o que você vê (com os arquivos) para guardar fora.'
          : 'Os arquivos ficam <b class="text-white/80">só neste navegador</b>. O backup do Financeiro leva apenas os dados; este leva os arquivos junto.'}</p>
        <div class="flex flex-wrap gap-2 mt-3">
          <button type="button" class="hc-btn hc-btn-sm" data-acao="backup">${ui.icone('download', 'w-3.5 h-3.5')} Exportar com arquivos</button>
          <button type="button" class="hc-btn hc-btn-sm" data-acao="restaurar">${ui.icone('upload', 'w-3.5 h-3.5')} Restaurar</button>
          <input type="file" id="cofre-backup-arquivo" accept=".json,application/json" class="sr-only" tabindex="-1">
          ${store.documentos().some((d) => d.exemplo) ? '<button type="button" class="hc-btn hc-btn-sm" data-acao="exemplo-remover">Remover exemplos</button>' : ''}
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------------
     FORMULÁRIO DO DOCUMENTO (novo / editar)
     ------------------------------------------------------------------------ */
  function abrirForm(existente, padrao, aoSalvar) {
    const perfil = ctx.perfil;
    const novo = !existente;
    const pad = padrao || {};
    const arquivoInicial = pad.arquivoInicial || null;
    const tipoInicial = pad.tipo || (arquivoInicial ? store.sugerirTipoDocumento(arquivoInicial.name) : 'outros');
    const d = existente ? Object.assign({}, existente) : {
      titulo: pad.titulo || (arquivoInicial ? nomeSemExtensao(arquivoInicial.name) : ''),
      tipo: tipoInicial,
      escopo: pad.escopo || escopoPadrao(tipoInicial),
      entidadeId: pad.entidadeId || '',
      transacaoId: pad.transacaoId || '',
      emissao: pad.emissao || '',
      validade: '',
      avisoDias: tipoDoc(tipoInicial).aviso,
      valor: pad.valor || null,
      numero: '',
      obs: '',
      arquivo: null,
    };

    const ents = store.entidadesLancaveis(perfil).slice();
    const entAtual = d.entidadeId && store.entidade(d.entidadeId);
    if (entAtual && !ents.includes(entAtual)) ents.push(entAtual);

    // Lançamentos para vincular: os mais recentes visíveis (+ o já vinculado)
    const txs = store.transacoesVisiveis(perfil)
      .filter((t) => t.tipo !== 'transferencia')
      .sort((a, b) => b.data.localeCompare(a.data))
      .slice(0, 300);
    const txAtual = d.transacaoId && store.transacao(d.transacaoId);
    if (txAtual && !txs.includes(txAtual)) txs.unshift(txAtual);
    const rotuloTx = (t) => `${util.fmtData(t.data)} · ${t.descricao}${ctx.privado() ? '' : ` · ${brl(t.valor)}`}`;

    const avisos = OPCOES_AVISO.includes(Number(d.avisoDias)) ? OPCOES_AVISO : OPCOES_AVISO.concat(Number(d.avisoDias)).sort((a, b) => a - b);

    const corpo = `
      <form class="space-y-4" novalidate>
        <div data-area-arquivo></div>
        <input type="file" data-arquivo-input accept="${ACEITOS}" class="sr-only" tabindex="-1">
        <label class="block">
          <span class="hc-label">Título</span>
          <input class="hc-field" name="titulo" maxlength="120" autocomplete="off" placeholder="Ex.: Seguro do carro 2026, Garantia geladeira, CNH" value="${esc(d.titulo)}" data-foco>
        </label>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label class="block">
            <span class="hc-label">Tipo</span>
            <select class="hc-field" name="tipo">${HC.TIPOS_DOCUMENTO.map((t) => opcao(t.id, t.nome, d.tipo)).join('')}</select>
          </label>
          <label class="block">
            <span class="hc-label">Vincular a</span>
            <select class="hc-field" name="entidadeId">
              <option value="">Nenhuma entidade</option>
              ${ents.map((e) => opcao(e.id, e.nome, d.entidadeId)).join('')}
            </select>
          </label>
        </div>
        <label class="block">
          <span class="hc-label">Lançamento do Financeiro (opcional)</span>
          <select class="hc-field" name="transacaoId">
            <option value="">Nenhum lançamento</option>
            ${txs.map((t) => opcao(t.id, rotuloTx(t), d.transacaoId)).join('')}
          </select>
        </label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="hc-label">Emissão / compra</span>
            <input class="hc-field" type="date" name="emissao" value="${esc(d.emissao || '')}">
          </label>
          <label class="block">
            <span class="hc-label">Validade</span>
            <input class="hc-field" type="date" name="validade" value="${esc(d.validade || '')}">
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 -mt-1">
          <span class="text-[11px] text-white/45 mr-1">Validade a partir da emissão:</span>
          ${[1, 2, 5, 10].map((n) => `<button type="button" class="hc-btn hc-btn-sm" data-anos="${n}">+${n} ano${n > 1 ? 's' : ''}</button>`).join('')}
          <button type="button" class="hc-btn hc-btn-sm" data-anos="0">Sem validade</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label class="block">
            <span class="hc-label">Avisar com antecedência</span>
            <select class="hc-field" name="avisoDias">${avisos.map((n) => opcao(n, `${n} dias antes`, d.avisoDias)).join('')}</select>
          </label>
          <label class="block">
            <span class="hc-label">Valor (R$, opcional)</span>
            <input class="hc-field" name="valor" inputmode="numeric" data-dinheiro autocomplete="off" placeholder="Prêmio, preço do produto…" value="${d.valor ? util.centavosParaTexto(d.valor) : ''}">
          </label>
        </div>
        <div>
          <span class="hc-label">Quem vê</span>
          ${ui.segmentado({ nome: 'escopo', valor: d.escopo, cheio: true, rotulo: 'Quem vê', opcoes: escoposPermitidos(d.escopo) })}
        </div>
        <label class="block">
          <span class="hc-label">Número / emissor (opcional)</span>
          <input class="hc-field" name="numero" maxlength="80" autocomplete="off" placeholder="Nº da apólice, NF, seguradora, loja…" value="${esc(d.numero)}">
        </label>
        <label class="block">
          <span class="hc-label">Observações (opcional)</span>
          <textarea class="hc-field" name="obs" rows="2" maxlength="1000">${esc(d.obs)}</textarea>
        </label>
        ${existente ? `<p class="text-[11px] text-white/40">Cadastrado em ${util.fmtData(util.isoDe(new Date(d.criadoEm)))} · atualizado em ${util.fmtData(util.isoDe(new Date(d.atualizadoEm)))}</p>` : ''}
        <p class="text-xs text-rose-300 hidden" data-erro role="alert"></p>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div>${existente ? `<button type="button" class="hc-btn hc-btn-danger" data-excluir>${ui.icone('lixo', 'w-3.5 h-3.5')} Excluir</button>` : ''}</div>
          <div class="flex gap-2">
            <button type="button" class="hc-btn" data-cancelar>Cancelar</button>
            <button type="submit" class="hc-btn hc-btn-accent">${novo ? 'Guardar no Cofre' : 'Salvar'}</button>
          </div>
        </div>
      </form>`;

    let urlPrevia = null;
    const limparPrevia = () => { if (urlPrevia) { URL.revokeObjectURL(urlPrevia); urlPrevia = null; } };

    ui.modal({
      titulo: novo ? 'Novo documento' : 'Documento',
      subtitulo: novo ? 'Ligue o arquivo a quem ele pertence e informe a validade para o Radar avisar.' : '',
      largura: 'max-w-xl',
      corpo,
      aoFechar: limparPrevia,
      aoMontar: (painel, fechar) => {
        const form = painel.querySelector('form');
        const campo = (nome) => form.elements.namedItem(nome);
        const area = form.querySelector('[data-area-arquivo]');
        const inputArquivo = form.querySelector('[data-arquivo-input]');
        ui.ligarSegmentados(form);

        // Estado do arquivo dentro do formulário
        let arquivoNovo = arquivoInicial;
        let removerAtual = false;
        let tipoTocado = !novo || Boolean(pad.tipo);
        let avisoTocado = !novo;
        let escopoTocado = !novo || Boolean(pad.escopo);
        let ajustandoEscopo = false; // mudança feita pelo próprio formulário, não pelo usuário

        const desenharArquivo = () => {
          limparPrevia();
          const atual = !removerAtual && d.arquivo;
          if (arquivoNovo) {
            area.innerHTML = `
              <div class="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/[0.1]">
                <span class="hc-row-ico">${ui.icone('clipe')}</span>
                <span class="min-w-0 flex-1">
                  <span class="block text-[13px] font-medium text-white truncate">${esc(arquivoNovo.name)}</span>
                  <span class="block text-[11px] text-white/50">${util.tamanhoArquivo(arquivoNovo.size)} · será guardado ao salvar</span>
                </span>
                <button type="button" class="hc-btn hc-btn-sm" data-arq="trocar">Trocar</button>
                <button type="button" class="hc-icon-btn" data-arq="descartar" aria-label="Descartar arquivo escolhido">${ui.icone('x')}</button>
              </div>
              ${/^image\//.test(arquivoNovo.type) ? '<img data-previa alt="Prévia do arquivo" class="mt-2 max-h-56 rounded-xl border border-white/10 mx-auto">' : ''}`;
            const img = area.querySelector('[data-previa]');
            if (img) { urlPrevia = URL.createObjectURL(arquivoNovo); img.src = urlPrevia; }
          } else if (atual) {
            area.innerHTML = `
              <div class="flex flex-wrap items-center gap-3 p-3 rounded-2xl bg-white/[0.04] border border-white/[0.1]">
                <span class="hc-row-ico">${ui.icone('clipe')}</span>
                <span class="min-w-0 flex-1">
                  <span class="block text-[13px] font-medium text-white truncate">${esc(d.arquivo.nome)}</span>
                  <span class="block text-[11px] text-white/50">${util.tamanhoArquivo(d.arquivo.tamanho)}</span>
                </span>
                <span class="flex gap-1.5">
                  <button type="button" class="hc-btn hc-btn-sm" data-arq="abrir">${ui.icone('olho', 'w-3.5 h-3.5')} Abrir</button>
                  <button type="button" class="hc-btn hc-btn-sm" data-arq="baixar">${ui.icone('download', 'w-3.5 h-3.5')}</button>
                  <button type="button" class="hc-btn hc-btn-sm" data-arq="trocar">Trocar</button>
                  <button type="button" class="hc-icon-btn" data-arq="remover" aria-label="Remover arquivo">${ui.icone('lixo')}</button>
                </span>
              </div>
              ${/^image\//.test(d.arquivo.mime) ? '<img data-previa alt="Prévia do arquivo" class="mt-2 max-h-56 rounded-xl border border-white/10 mx-auto hidden">' : ''}`;
            const img = area.querySelector('[data-previa]');
            if (img) {
              HC.arquivos.obter(d.arquivo.id).then((blob) => {
                if (!blob || !document.contains(img)) return;
                urlPrevia = URL.createObjectURL(blob);
                img.src = urlPrevia;
                img.classList.remove('hidden');
              }).catch(() => {});
            }
          } else {
            area.innerHTML = `
              <button type="button" class="hc-dropzone w-full !py-4" data-arq="trocar" data-dropzone-form>
                <span class="hc-accent-text">${ui.icone('upload', 'w-5 h-5')}</span>
                <span class="text-[13px] font-semibold text-white">Anexar PDF ou foto</span>
                <span class="text-[11px] text-white/50">ou arraste o arquivo para cá · opcional</span>
              </button>`;
          }
        };

        const escolherArquivo = (arq) => {
          if (!arq) return;
          if (arq.size > HC.arquivos.LIMITE_BYTES) {
            ctx.toast(`"${arq.name}" passa de ${util.tamanhoArquivo(HC.arquivos.LIMITE_BYTES)}.`);
            return;
          }
          arquivoNovo = arq;
          if (!campo('titulo').value.trim()) campo('titulo').value = nomeSemExtensao(arq.name);
          sugerirTipo(arq.name);
          desenharArquivo();
        };

        const sugerirTipo = (textoExtra) => {
          if (tipoTocado) return;
          const tipo = store.sugerirTipoDocumento(`${campo('titulo').value} ${textoExtra || ''}`);
          if (tipo === 'outros' && campo('tipo').value !== 'outros') return;
          campo('tipo').value = tipo;
          aplicarTipo();
        };

        const aplicarTipo = () => {
          const tipo = campo('tipo').value;
          if (!avisoTocado) {
            const n = tipoDoc(tipo).aviso;
            if (![...campo('avisoDias').options].some((o) => Number(o.value) === n)) campo('avisoDias').insertAdjacentHTML('beforeend', opcao(n, `${n} dias antes`, n));
            campo('avisoDias').value = String(n);
          }
          if (!escopoTocado) {
            ajustandoEscopo = true;
            ui.definirSegmentado(form, 'escopo', escopoPadrao(tipo));
            ajustandoEscopo = false;
          }
        };

        area.addEventListener('click', (e) => {
          const b = e.target.closest('[data-arq]');
          if (!b) return;
          const acao = b.dataset.arq;
          if (acao === 'trocar') inputArquivo.click();
          if (acao === 'descartar') { arquivoNovo = null; desenharArquivo(); }
          if (acao === 'remover') { removerAtual = true; desenharArquivo(); }
          if (acao === 'abrir') abrirArquivo(d);
          if (acao === 'baixar') baixarArquivo(d);
        });
        const fundoModal = painel.parentNode; // inclui o fundo escuro: soltar fora do formulário não abre o arquivo no navegador
        ['dragenter', 'dragover'].forEach((t) => fundoModal.addEventListener(t, (e) => { e.preventDefault(); }));
        fundoModal.addEventListener('drop', (e) => {
          e.preventDefault();
          if (e.dataTransfer && e.dataTransfer.files.length) escolherArquivo(e.dataTransfer.files[0]);
        });
        inputArquivo.addEventListener('change', () => {
          escolherArquivo(inputArquivo.files[0]);
          inputArquivo.value = '';
        });

        campo('titulo').addEventListener('input', () => sugerirTipo(arquivoNovo ? arquivoNovo.name : ''));
        campo('tipo').addEventListener('change', () => { tipoTocado = true; aplicarTipo(); });
        campo('avisoDias').addEventListener('change', () => { avisoTocado = true; });
        campo('escopo').addEventListener('change', () => { if (!ajustandoEscopo) escopoTocado = true; });
        campo('transacaoId').addEventListener('change', () => {
          const t = store.transacao(campo('transacaoId').value);
          if (!t) return;
          if (!campo('emissao').value) campo('emissao').value = t.data;
          if (!campo('entidadeId').value && t.entidadeId && [...campo('entidadeId').options].some((o) => o.value === t.entidadeId)) campo('entidadeId').value = t.entidadeId;
          if (!campo('valor').value) campo('valor').value = util.centavosParaTexto(t.valor);
        });
        form.querySelectorAll('[data-anos]').forEach((b) => b.addEventListener('click', () => {
          const anos = Number(b.dataset.anos);
          if (!anos) { campo('validade').value = ''; return; }
          const base = util.validaISO(campo('emissao').value) ? campo('emissao').value : util.hoje();
          if (!campo('emissao').value) campo('emissao').value = base;
          campo('validade').value = somarAnos(base, anos);
        }));

        desenharArquivo();
        if (novo && !pad.tipo) sugerirTipo(arquivoInicial ? arquivoInicial.name : '');

        form.querySelector('[data-cancelar]').addEventListener('click', fechar);
        const btnExcluir = form.querySelector('[data-excluir]');
        if (btnExcluir) {
          btnExcluir.addEventListener('click', async () => {
            const ok = await ui.confirmar({
              titulo: 'Excluir documento?',
              mensagem: `"${d.titulo}"${d.arquivo ? ' e o arquivo anexado' : ''} saem do Cofre deste navegador. Não há como desfazer.`,
              rotulo: 'Excluir',
              perigo: true,
            });
            if (!ok) return;
            store.removerDocumento(d.id);
            if (d.arquivo) HC.arquivos.remover(d.arquivo.id).catch(() => {});
            fechar();
            if (estaNaTela()) render(false);
            if (aoSalvar) aoSalvar(null);
            ctx.toast('Documento excluído.');
          });
        }

        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const erro = form.querySelector('[data-erro]');
          const falha = (msg, el) => {
            erro.textContent = msg;
            erro.classList.remove('hidden');
            if (el) el.focus();
          };
          const titulo = campo('titulo').value.trim();
          if (!titulo && !arquivoNovo && !(d.arquivo && !removerAtual)) return falha('Dê um título ou anexe um arquivo.', campo('titulo'));
          const emissao = campo('emissao').value;
          const validade = campo('validade').value;
          if (emissao && !util.validaISO(emissao)) return falha('Data de emissão inválida.', campo('emissao'));
          if (validade && !util.validaISO(validade)) return falha('Data de validade inválida.', campo('validade'));
          if (emissao && validade && validade < emissao) return falha('A validade não pode ser antes da emissão.', campo('validade'));
          const valorTexto = campo('valor').value.trim();
          const valor = valorTexto ? util.lerValor(valorTexto) : null;
          if (valorTexto && (!valor || valor < 0)) return falha('Valor inválido.', campo('valor'));

          const botao = form.querySelector('button[type="submit"]');
          botao.disabled = true;
          const escopo = campo('escopo').value;
          let arquivo = d.arquivo && !removerAtual ? d.arquivo : null;
          const apagarDepois = [];
          if (d.arquivo && (removerAtual || arquivoNovo)) apagarDepois.push(d.arquivo.id);
          try {
            if (arquivoNovo) {
              arquivo = await HC.arquivos.salvar(arquivoNovo, { escopo });
            } else if (arquivo && existente && existente.escopo !== escopo) {
              // Na nuvem o arquivo fica na pasta do escopo: mudou quem vê, o arquivo muda junto
              arquivo = Object.assign({}, arquivo, { id: await HC.arquivos.mover(arquivo.id, escopo) });
            }
          } catch (err) {
            botao.disabled = false;
            return falha(`Não foi possível guardar o arquivo: ${err && err.message ? err.message : err}`);
          }

          const salvo = store.salvarDocumento(Object.assign({}, existente || {}, {
            titulo, tipo: campo('tipo').value, escopo,
            entidadeId: campo('entidadeId').value || null, transacaoId: campo('transacaoId').value || null,
            emissao: emissao || null, validade: validade || null, avisoDias: Number(campo('avisoDias').value),
            valor, numero: campo('numero').value, obs: campo('obs').value, arquivo,
            autor: existente ? existente.autor : perfil,
          }));
          apagarDepois.forEach((id) => HC.arquivos.remover(id).catch(() => {}));
          estado.destaque = salvo.id;
          fechar();
          if (estaNaTela()) render(false);
          if (aoSalvar) aoSalvar(salvo);
          ctx.toast(novo ? `"${salvo.titulo}" guardado no Cofre.` : 'Documento atualizado.');
        });
      },
    });
  }

  /* ------------------------------------------------------------------------
     VÁRIOS ARQUIVOS DE UMA VEZ
     ------------------------------------------------------------------------ */
  async function receberArquivos(lista) {
    const arquivos = Array.from(lista || []);
    if (!arquivos.length) return;
    const grandes = arquivos.filter((a) => a.size > HC.arquivos.LIMITE_BYTES);
    const validos = arquivos.filter((a) => a.size <= HC.arquivos.LIMITE_BYTES);
    if (grandes.length) ctx.toast(`${plural(grandes.length, 'arquivo passa', 'arquivos passam')} de ${util.tamanhoArquivo(HC.arquivos.LIMITE_BYTES)} e ficou de fora.`);
    if (!validos.length) return;
    if (validos.length === 1) { abrirForm(null, { arquivoInicial: validos[0] }); return; }

    const guardados = [];
    for (const arq of validos) {
      try {
        guardados.push([arq, await HC.arquivos.salvar(arq, { escopo: escopoPadrao(store.sugerirTipoDocumento(arq.name)) })]);
      } catch (err) {
        ctx.toast(`Parei em "${arq.name}": ${err && err.message ? err.message : err}`);
        break;
      }
    }
    store.emLote(() => {
      guardados.forEach(([arq, meta]) => {
        const tipo = store.sugerirTipoDocumento(arq.name);
        store.salvarDocumento({ titulo: nomeSemExtensao(arq.name), tipo, escopo: escopoPadrao(tipo), arquivo: meta, autor: ctx.perfil });
      });
    });
    render(false);
    if (guardados.length) ctx.toast(`${plural(guardados.length, 'documento guardado', 'documentos guardados')} — abra cada um para informar a validade.`);
  }

  /* ------------------------------------------------------------------------
     BACKUP DO COFRE (metadados + arquivos em base64 num único JSON)
     ------------------------------------------------------------------------ */
  const blobParaBase64 = (blob) => new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] || '');
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsDataURL(blob);
  });

  function base64ParaBlob(b64, mime) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || 'application/octet-stream' });
  }

  async function exportarBackup() {
    const docs = store.documentos();
    ctx.toast('Preparando o backup do Cofre…');
    const arquivos = [];
    let faltando = 0;
    for (const d of docs) {
      if (!d.arquivo) continue;
      const blob = await HC.arquivos.obter(d.arquivo.id).catch(() => null);
      if (!blob) { faltando += 1; continue; }
      arquivos.push(Object.assign({}, d.arquivo, { base64: await blobParaBase64(blob) }));
    }
    const conteudo = { app: 'home-center', tipo: 'backup-cofre', versao: 1, exportadoEm: new Date().toISOString(), documentos: docs, arquivos };
    ui.baixarArquivo(`home-center-cofre-${util.hoje()}.json`, JSON.stringify(conteudo), 'application/json');
    ctx.toast(`Backup do Cofre exportado: ${plural(docs.length, 'documento', 'documentos')}, ${plural(arquivos.length, 'arquivo', 'arquivos')}${faltando ? ` (${faltando} não estava${faltando === 1 ? '' : 'm'} neste navegador)` : ''}.`);
  }

  async function restaurarBackup(arquivo) {
    let obj = null;
    try {
      obj = JSON.parse(await ui.lerArquivoTexto(arquivo));
    } catch (err) {
      obj = null;
    }
    if (!obj || obj.app !== 'home-center' || obj.tipo !== 'backup-cofre' || !Array.isArray(obj.documentos)) {
      ctx.toast('Esse arquivo não é um backup do Cofre do Home Center.');
      return;
    }
    const ok = await ui.confirmar({
      titulo: 'Restaurar backup do Cofre?',
      mensagem: `${plural(obj.documentos.length, 'documento será somado', 'documentos serão somados')} ao Cofre (os que já existem são atualizados). Nada do Financeiro muda.`,
      rotulo: 'Restaurar',
    });
    if (!ok) return;
    // Cada arquivo vai para o escopo do documento dele (na nuvem isso define quem vê)
    const escopoDoArquivo = new Map();
    obj.documentos.forEach((d) => { if (d && d.arquivo) escopoDoArquivo.set(d.arquivo.id, d.escopo); });
    const novosIds = new Map();
    let gravados = 0;
    try {
      for (const a of obj.arquivos || []) {
        if (!a || !a.id || typeof a.base64 !== 'string') continue;
        const meta = await HC.arquivos.salvar(base64ParaBlob(a.base64, a.mime), { id: a.id, nome: a.nome, escopo: escopoDoArquivo.get(a.id) || 'casal' });
        novosIds.set(a.id, meta.id);
        gravados += 1;
      }
    } catch (err) {
      ctx.toast(`Restauração interrompida: ${err && err.message ? err.message : err}`);
    }
    const permitidos = store.escoposPermitidos(ctx.perfil);
    let pulados = 0;
    store.emLote(() => obj.documentos.forEach((d) => {
      if (!d || !d.id) return;
      if (store.slotSessao && !permitidos.includes(d.escopo)) { pulados += 1; return; } // pessoal do outro membro
      const copia = Object.assign({}, d);
      if (copia.arquivo && novosIds.has(copia.arquivo.id)) copia.arquivo = Object.assign({}, copia.arquivo, { id: novosIds.get(copia.arquivo.id) });
      store.salvarDocumento(copia);
    }));
    if (pulados) ctx.toast(`${plural(pulados, 'documento pessoal do outro membro ficou', 'documentos pessoais do outro membro ficaram')} de fora.`);
    render(false);
    ctx.toast(`Cofre restaurado: ${plural(obj.documentos.length, 'documento', 'documentos')}, ${plural(gravados, 'arquivo', 'arquivos')}.`);
  }

  /* ------------------------------------------------------------------------
     EXEMPLOS (só metadados, sem arquivos)
     ------------------------------------------------------------------------ */
  function carregarExemplos() {
    const h = util.hoje();
    const ent = (tipo) => (store.entidadesVisiveis(ctx.perfil).find((e) => e.tipo === tipo) || {}).id || null;
    const ex = (titulo, tipo, emissaoDias, validadeDias, extra) => Object.assign({
      titulo, tipo, escopo: 'casal', autor: ctx.perfil, exemplo: true,
      emissao: emissaoDias == null ? null : util.addDias(h, emissaoDias),
      validade: validadeDias == null ? null : util.addDias(h, validadeDias),
    }, extra || {});
    store.emLote(() => {
      [
        ex('Seguro do carro', 'apolice', -345, 20, { entidadeId: ent('carro'), numero: 'Apólice 0012345', valor: 248000 }),
        ex('CRLV do carro', 'veiculo', -370, -5, { entidadeId: ent('carro') }),
        ex('Garantia — Geladeira', 'garantia', -340, 25, { entidadeId: ent('casa'), numero: 'NF 44821', valor: 389900 }),
        ex('Contrato de aluguel', 'contrato', -65, 300, { entidadeId: ent('casa') }),
        ex('Carteira de vacinação do pet', 'saude', null, null, { entidadeId: ent('pet') }),
      ].forEach((d) => store.salvarDocumento(d));
    });
    render(false);
    ctx.toast('Exemplos carregados (sem arquivos) — remova quando quiser em Backup do Cofre.');
  }

  /* ------------------------------------------------------------------------
     EVENTOS (delegação no elemento raiz)
     ------------------------------------------------------------------------ */
  function ligarEventos() {
    raiz.addEventListener('click', aoClicar);
    raiz.addEventListener('change', aoMudar);
    raiz.addEventListener('input', (e) => {
      if (e.target.name !== 'f-busca') return;
      estado.filtro.busca = e.target.value;
      const alvo = raiz.querySelector('#cofre-lista');
      if (alvo) alvo.innerHTML = htmlLista();
    });
    const zona = raiz.querySelector('[data-dropzone]');
    if (zona) {
      ['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (e) => { e.preventDefault(); zona.classList.add('is-over'); }));
      ['dragleave', 'drop'].forEach((t) => zona.addEventListener(t, () => zona.classList.remove('is-over')));
      zona.addEventListener('drop', (e) => {
        e.preventDefault();
        if (e.dataTransfer && e.dataTransfer.files.length) receberArquivos(e.dataTransfer.files);
      });
    }
  }

  async function aoClicar(e) {
    const alvo = e.target.closest('[data-acao]');
    if (!alvo || !raiz.contains(alvo)) return;
    const { acao, id, valor } = alvo.dataset;
    switch (acao) {
      case 'novo':
        abrirForm(null);
        break;
      case 'editar': {
        const d = store.documento(id);
        if (d) abrirForm(d);
        break;
      }
      case 'abrir':
        abrirArquivo(store.documento(id));
        break;
      case 'filtrar-situacao':
        estado.filtro = Object.assign(filtroVazio(), { situacao: valor });
        render(false);
        break;
      case 'limpar-filtros':
        estado.filtro = filtroVazio();
        render(false);
        break;
      case 'exemplo':
        carregarExemplos();
        break;
      case 'exemplo-remover': {
        const ok = await ui.confirmar({ titulo: 'Remover exemplos do Cofre?', mensagem: 'Os documentos de exemplo saem. Os seus continuam.', rotulo: 'Remover' });
        if (!ok) return;
        store.emLote(() => store.documentos().filter((d) => d.exemplo).forEach((d) => store.removerDocumento(d.id)));
        render(false);
        ctx.toast('Exemplos removidos.');
        break;
      }
      case 'backup':
        exportarBackup().catch((err) => ctx.toast(`Falha no backup: ${err && err.message ? err.message : err}`));
        break;
      case 'restaurar': {
        const input = raiz.querySelector('#cofre-backup-arquivo');
        if (input) input.click();
        break;
      }
      default:
        break;
    }
  }

  function aoMudar(e) {
    const el = e.target;
    const f = estado.filtro;
    if (el.name === 'f-tipo') { f.tipo = el.value; render(false); return; }
    if (el.name === 'f-entidade') { f.entidade = el.value; render(false); return; }
    if (el.name === 'f-situacao') { f.situacao = el.value; render(false); return; }
    if (el.name === 'cofre-upload') {
      const arquivos = Array.from(el.files || []);
      el.value = '';
      receberArquivos(arquivos);
      return;
    }
    if (el.id === 'cofre-backup-arquivo' && el.files[0]) {
      const arq = el.files[0];
      el.value = '';
      restaurarBackup(arq);
    }
  }

  /* ------------------------------------------------------------------------
     API PÚBLICA DO MÓDULO
     ------------------------------------------------------------------------ */
  HC.cofre = {
    /** contexto: { viewport, perfil, nomePerfil(k), corPerfil(k), privado(), toast(msg), irPara(modulo) } */
    montar(contexto) {
      ctx = contexto;
      render(true);
    },
    /** Abre o formulário de novo documento a partir de outro módulo (ex.: anexar comprovante no Financeiro). */
    novoDocumento(contexto, padrao, aoSalvar) {
      ctx = contexto;
      abrirForm(null, padrao, aoSalvar);
    },
    editarDocumento(contexto, id, aoSalvar) {
      ctx = contexto;
      const d = store.documento(id);
      if (d) abrirForm(d, null, aoSalvar);
    },
    abrirArquivo(contexto, id) {
      ctx = contexto;
      abrirArquivo(store.documento(id));
    },
    textoSituacao,
  };
})();
