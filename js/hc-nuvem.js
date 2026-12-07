/* ==========================================================================
   HOME CENTER — NUVEM (Supabase: login, família, sincronização e arquivos)
   --------------------------------------------------------------------------
   • Login real por e-mail e senha (cada membro tem o seu).
   • Família com dois membros: titular (perfil1) e convidado (perfil2).
   • Os dados continuam passando pelo HC.store (as telas não mudam): ao entrar,
     tudo o que o usuário pode ver é baixado; cada alteração é enviada ao banco
     e o que o outro membro lança chega em tempo real.
   • O banco decide o que cada um vê (supabase/schema.sql): o pessoal de um
     nunca chega ao navegador do outro.
   • Arquivos do Cofre: Storage privado, em <família>/<escopo>/<arquivo>.

   Sem js/hc-config.js preenchido, HC.nuvem.ativo = false e o app segue no
   modo local (navegador).
   ========================================================================== */
(function () {
  'use strict';

  const HC = window.HC;
  const cfg = window.HC_CONFIG || {};
  const disponivel = Boolean(HC && HC.store && cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase && window.supabase.createClient);

  const nuvem = { ativo: disponivel };
  if (HC) HC.nuvem = nuvem;
  if (!disponivel) return;

  const { util, store } = HC;
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  nuvem.cliente = sb;

  // Tabela → campo do registro que diz quem vê (contas usam "dono")
  const TABELAS = { contas: 'dono', entidades: 'escopo', transacoes: 'escopo', documentos: 'escopo', lista: 'escopo', notas: 'escopo' };
  // Tabelas que chegaram depois (Compras): se o SQL ainda não foi rodado, o app segue sem elas
  const OPCIONAIS = new Set(['lista', 'notas']);
  const ausentes = new Set();
  const tabelasAtivas = () => Object.entries(TABELAS).filter(([t]) => !ausentes.has(t));
  nuvem.tabelaDisponivel = (t) => Boolean(contexto) && !ausentes.has(t);
  const BUCKET = 'cofre';

  let contexto = null;   // { user, membro, familia, membros, convite }
  let espelho = null;    // o que o banco tem: { contas: Map(id → json), ..., familia: json }
  let canal = null;
  let timerSync = null;
  let sincronizando = false;
  let deNovo = false;
  let ultimaCarga = 0;
  let status = 'ok';
  const ouvintesStatus = new Set();
  const ouvintesMembros = new Set();
  let aoRecuperar = null;

  /* ------------------------------------------------------------------------
     MENSAGENS DE ERRO EM PORTUGUÊS
     ------------------------------------------------------------------------ */
  function traduzir(err) {
    const msg = String((err && (err.message || err.error_description)) || err || '');
    const m = msg.toLowerCase();
    if (m.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
    if (m.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar (veja a caixa de entrada e o spam).';
    if (m.includes('already registered') || m.includes('already been registered')) return 'Esse e-mail já tem cadastro. Use "Entrar" ou "Esqueci a senha".';
    if (m.includes('password should be at least') || m.includes('weak password')) return 'A senha precisa ter pelo menos 6 caracteres (use letras e números).';
    if (m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';
    if (m.includes('unable to validate email') || m.includes('invalid email')) return 'E-mail inválido.';
    if (m.includes('failed to fetch') || m.includes('network')) return 'Sem conexão com a internet.';
    if (m.includes('jwt') || m.includes('not authenticated')) return 'Sua sessão expirou. Entre de novo.';
    return msg || 'Algo deu errado. Tente de novo.';
  }
  nuvem.traduzir = traduzir;

  function definirStatus(novo, detalhe) {
    status = novo;
    ouvintesStatus.forEach((fn) => { try { fn(novo, detalhe); } catch (e) { console.error(e); } });
  }
  nuvem.aoStatus = (fn) => { ouvintesStatus.add(fn); return () => ouvintesStatus.delete(fn); };
  nuvem.aoMudarMembros = (fn) => { ouvintesMembros.add(fn); return () => ouvintesMembros.delete(fn); };
  Object.defineProperty(nuvem, 'status', { get: () => status });
  Object.defineProperty(nuvem, 'contexto', { get: () => contexto });

  /* ------------------------------------------------------------------------
     LOGIN
     ------------------------------------------------------------------------ */
  const urlDoSite = () => `${location.origin}${location.pathname}`;

  nuvem.usuarioAtual = async () => {
    const { data } = await sb.auth.getSession();
    return data && data.session ? data.session.user : null;
  };

  nuvem.entrar = async (email, senha) => {
    const { data, error } = await sb.auth.signInWithPassword({ email: String(email).trim(), password: senha });
    if (error) throw new Error(traduzir(error));
    return data.user;
  };

  /** Cria o login. Se o projeto exige confirmação de e-mail, devolve { confirmar: true }. */
  nuvem.cadastrar = async (nome, email, senha) => {
    const { data, error } = await sb.auth.signUp({
      email: String(email).trim(),
      password: senha,
      options: { data: { nome: String(nome || '').trim() }, emailRedirectTo: urlDoSite() },
    });
    if (error) throw new Error(traduzir(error));
    // Supabase devolve um usuário sem identidades quando o e-mail já existe (para não vazar quem tem conta)
    if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) {
      throw new Error('Esse e-mail já tem cadastro. Use "Entrar" ou "Esqueci a senha".');
    }
    return { confirmar: !data.session, user: data.user };
  };

  nuvem.recuperarSenha = async (email) => {
    const { error } = await sb.auth.resetPasswordForEmail(String(email).trim(), { redirectTo: urlDoSite() });
    if (error) throw new Error(traduzir(error));
  };

  nuvem.definirNovaSenha = async (senha) => {
    const { error } = await sb.auth.updateUser({ password: senha });
    if (error) throw new Error(traduzir(error));
  };

  /** Chamado quando a pessoa volta pelo link de "Esqueci a senha" (mesmo se o aviso chegou antes da tela). */
  let recuperacaoPendente = false;
  nuvem.aoRecuperarSenha = (fn) => {
    aoRecuperar = fn;
    if (recuperacaoPendente) { recuperacaoPendente = false; fn(); }
  };
  sb.auth.onAuthStateChange((evento) => {
    if (evento !== 'PASSWORD_RECOVERY') return;
    if (aoRecuperar) aoRecuperar();
    else recuperacaoPendente = true;
  });

  /** Algo mudou porque o OUTRO membro lançou/alterou (para a tela se redesenhar). */
  const ouvintesRemotos = new Set();
  nuvem.aoMudancaRemota = (fn) => { ouvintesRemotos.add(fn); return () => ouvintesRemotos.delete(fn); };
  const avisarRemoto = () => ouvintesRemotos.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });

  nuvem.sair = async () => {
    desligar();
    await sb.auth.signOut();
  };

  /* ------------------------------------------------------------------------
     FAMÍLIA
     ------------------------------------------------------------------------ */
  async function rpc(nome, args) {
    const { data, error } = await sb.rpc(nome, args || {});
    if (error) throw new Error(traduzir(error));
    return data;
  }

  async function lerMembros(familiaId) {
    const [ms, cs] = await Promise.all([
      sb.from('membros').select('user_id, slot, papel, nome, email').eq('familia_id', familiaId).order('slot'),
      sb.from('convites').select('email, nome, slot, criado_em').eq('familia_id', familiaId),
    ]);
    if (ms.error) throw new Error(traduzir(ms.error));
    return { membros: ms.data || [], convite: cs.data && cs.data[0] ? cs.data[0] : null };
  }

  /**
   * Depois do login: aceita convite pendente (se houver), descobre a família e
   * baixa os dados. Devolve 'ok' ou 'sem-familia' (precisa criar uma).
   */
  nuvem.abrirFamilia = async () => {
    const user = await nuvem.usuarioAtual();
    if (!user) throw new Error('Faça login primeiro.');
    await rpc('aceitar_convite');
    const { data: membro, error } = await sb.from('membros').select('user_id, familia_id, slot, papel, nome, email').eq('user_id', user.id).maybeSingle();
    if (error) throw new Error(traduzir(error));
    if (!membro) {
      contexto = { user, membro: null, familia: null, membros: [], convite: null };
      return 'sem-familia';
    }
    await carregarTudo(user, membro);
    ligarTempoReal();
    return 'ok';
  };

  nuvem.criarFamilia = async (nomeFamilia, meuNome) => {
    await rpc('criar_familia', { p_nome_familia: nomeFamilia, p_meu_nome: meuNome });
    return nuvem.abrirFamilia();
  };

  nuvem.convidar = async (email, nome) => {
    await rpc('convidar_membro', { p_email: email, p_nome: nome });
    await atualizarMembros();
  };

  nuvem.cancelarConvite = async () => {
    await rpc('cancelar_convite');
    await atualizarMembros();
  };

  nuvem.atualizarMeuNome = async (nome) => {
    await rpc('atualizar_meu_nome', { p_nome: nome });
    await atualizarMembros();
  };

  async function atualizarMembros() {
    if (!contexto || !contexto.familia) return;
    const { membros, convite } = await lerMembros(contexto.familia.id);
    contexto.membros = membros;
    contexto.convite = convite;
    const eu = membros.find((m) => m.user_id === contexto.user.id);
    if (eu) contexto.membro = Object.assign({}, contexto.membro, eu);
    ouvintesMembros.forEach((fn) => { try { fn(contexto); } catch (e) { console.error(e); } });
  }

  /** Nome de quem ocupa o slot (perfil1/perfil2) ou do convidado pendente. */
  nuvem.nomeDoSlot = (slot) => {
    if (!contexto) return null;
    const m = contexto.membros.find((x) => x.slot === slot);
    if (m) return m.nome;
    if (contexto.convite && contexto.convite.slot === slot) return contexto.convite.nome;
    return null;
  };

  /* ------------------------------------------------------------------------
     CARGA E SINCRONIZAÇÃO
     ------------------------------------------------------------------------ */
  async function buscarTodos(tabela, familiaId) {
    const linhas = [];
    const PAGINA = 1000;
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await sb.from(tabela).select('id, dados').eq('familia_id', familiaId).range(de, de + PAGINA - 1);
      if (error && OPCIONAIS.has(tabela) && (error.code === 'PGRST205' || error.code === '42P01' || /could not find the table|does not exist/i.test(error.message || ''))) {
        ausentes.add(tabela);
        return [];
      }
      if (error) throw new Error(traduzir(error));
      linhas.push(...(data || []));
      if (!data || data.length < PAGINA) break;
    }
    return linhas;
  }

  const jsonFamilia = (d) => JSON.stringify({ config: d.config || {}, regras: d.regras || {} });

  async function carregarTudo(user, membro) {
    const fid = membro.familia_id;
    ausentes.clear();
    const [fam, pessoas, ...tabelas] = await Promise.all([
      sb.from('familias').select('id, nome, config, regras').eq('id', fid).single(),
      lerMembros(fid),
      ...Object.keys(TABELAS).map((t) => buscarTodos(t, fid)),
    ]);
    if (fam.error) throw new Error(traduzir(fam.error));

    const bruto = { versao: 1, regras: fam.data.regras || {}, config: fam.data.config || {} };
    espelho = {};
    Object.keys(TABELAS).forEach((t, i) => {
      bruto[t] = tabelas[i].map((r) => r.dados);
      espelho[t] = new Map(tabelas[i].map((r) => [r.id, JSON.stringify(r.dados)]));
    });

    contexto = { user, membro, familia: { id: fid, nome: fam.data.nome }, membros: pessoas.membros, convite: pessoas.convite };
    store.conectarNuvem({ aoGravar: agendarSync }, membro.slot, bruto);
    // config/regras normalizados pelo store: é a partir deles que comparamos
    espelho.familia = jsonFamilia(store.dados);
    HC.arquivos = arquivosNuvem;
    ultimaCarga = Date.now();
    definirStatus('ok');
  }

  function agendarSync() {
    clearTimeout(timerSync);
    definirStatus('salvando');
    timerSync = setTimeout(sincronizar, 450);
  }
  nuvem.sincronizarAgora = () => { clearTimeout(timerSync); return sincronizar(); };

  async function sincronizar() {
    if (!contexto || !contexto.familia || !espelho) return;
    if (sincronizando) { deNovo = true; return; }
    sincronizando = true;
    const fid = contexto.familia.id;
    const permitidos = new Set(['casal', contexto.membro.slot]);
    const d = store.dados;
    let ignorados = 0;
    try {
      for (const [tabela, campo] of tabelasAtivas()) {
        const atuais = new Map(d[tabela].map((x) => [x.id, x]));
        const enviar = [];
        atuais.forEach((item, id) => {
          const json = JSON.stringify(item);
          if (espelho[tabela].get(id) === json) return;
          const escopo = item[campo] || 'casal';
          if (!permitidos.has(escopo)) { ignorados += 1; return; } // o banco recusaria (pessoal do outro)
          enviar.push({ id, familia_id: fid, escopo, dados: item, atualizado_em: new Date().toISOString() });
        });
        for (let i = 0; i < enviar.length; i += 500) {
          const lote = enviar.slice(i, i + 500);
          const { error } = await sb.from(tabela).upsert(lote, { onConflict: 'id' });
          if (error) throw error;
          lote.forEach((r) => espelho[tabela].set(r.id, JSON.stringify(r.dados)));
        }
        const apagar = [...espelho[tabela].keys()].filter((id) => !atuais.has(id));
        for (let i = 0; i < apagar.length; i += 200) {
          const lote = apagar.slice(i, i + 200);
          const { error } = await sb.from(tabela).delete().in('id', lote);
          if (error) throw error;
          lote.forEach((id) => espelho[tabela].delete(id));
        }
      }
      const fam = jsonFamilia(d);
      if (fam !== espelho.familia) {
        const { error } = await sb.from('familias').update({ config: d.config, regras: d.regras }).eq('id', fid);
        if (error) throw error;
        espelho.familia = fam;
      }
      if (ignorados) console.warn(`Home Center: ${ignorados} registro(s) pessoal(is) de outro membro não foram enviados.`);
      definirStatus('ok');
    } catch (err) {
      console.error('Home Center: falha ao sincronizar', err);
      definirStatus('erro', traduzir(err));
      clearTimeout(timerSync);
      timerSync = setTimeout(sincronizar, 10000); // tenta de novo em 10 s
    } finally {
      sincronizando = false;
      if (deNovo) { deNovo = false; agendarSync(); }
    }
  }

  /* ------------------------------------------------------------------------
     TEMPO REAL (o que o outro membro lança aparece aqui)
     ------------------------------------------------------------------------ */
  function aplicarLinha(tabela, evento, novo, velho) {
    if (!espelho) return;
    if (evento === 'DELETE') {
      const id = velho && velho.id;
      if (!id || !espelho[tabela].has(id)) return;
      espelho[tabela].delete(id);
      store.aplicarRemoto((d) => { d[tabela] = d[tabela].filter((x) => x.id !== id); });
      avisarRemoto();
      return;
    }
    if (!novo || !novo.dados) return;
    const json = JSON.stringify(novo.dados);
    if (espelho[tabela].get(novo.id) === json) return; // eco da minha própria gravação
    espelho[tabela].set(novo.id, json);
    store.aplicarRemoto((d) => {
      const i = d[tabela].findIndex((x) => x.id === novo.id);
      if (i > -1) d[tabela][i] = novo.dados;
      else d[tabela].push(novo.dados);
    });
    avisarRemoto();
  }

  function ligarTempoReal() {
    if (canal) sb.removeChannel(canal);
    const fid = contexto.familia.id;
    canal = sb.channel(`familia-${fid}`);
    tabelasAtivas().forEach(([tabela]) => {
      canal.on('postgres_changes', { event: '*', schema: 'public', table: tabela, filter: `familia_id=eq.${fid}` },
        (p) => aplicarLinha(tabela, p.eventType, p.new, p.old));
    });
    canal.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'familias', filter: `id=eq.${fid}` }, (p) => {
      if (!p.new) return;
      const remoto = { config: p.new.config || {}, regras: p.new.regras || {} };
      if (JSON.stringify(remoto) === espelho.familia) return;
      espelho.familia = JSON.stringify(remoto);
      store.aplicarRemoto((d) => {
        d.regras = remoto.regras;
        d.config = Object.assign(d.config || {}, remoto.config);
        d.config.metaMensal = Object.assign({ casal: 0, perfil1: 0, perfil2: 0 }, (remoto.config || {}).metaMensal || {});
      });
      contexto.familia.nome = p.new.nome || contexto.familia.nome;
      avisarRemoto();
    });
    canal.on('postgres_changes', { event: '*', schema: 'public', table: 'membros', filter: `familia_id=eq.${fid}` }, () => {
      atualizarMembros().catch(() => {});
    });
    canal.subscribe();
  }

  // Voltou para o app depois de um tempo: recarrega tudo (pega o que o tempo real possa ter perdido)
  // Nunca recarrega por cima de alterações locais que ainda não chegaram à nuvem.
  function temAlteracaoLocal() {
    if (!espelho) return false;
    const d = store.dados;
    return Object.keys(TABELAS).some((t) => d[t].length !== espelho[t].size
      || d[t].some((x) => espelho[t].get(x.id) !== JSON.stringify(x)))
      || jsonFamilia(d) !== espelho.familia;
  }

  // Fechar/recarregar a página com algo ainda não salvo: tenta enviar e avisa
  window.addEventListener('beforeunload', (e) => {
    if (!contexto || !temAlteracaoLocal()) return;
    clearTimeout(timerSync);
    sincronizar();
    e.preventDefault();
    e.returnValue = '';
  });

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !contexto || !contexto.membro) return;
    if (Date.now() - ultimaCarga < 60000 || sincronizando || status === 'salvando') return;
    if (temAlteracaoLocal()) {
      // Primeiro envia o que está pendente; se não conseguir, mantém a tela como está
      clearTimeout(timerSync);
      await sincronizar();
      if (status !== 'ok' || temAlteracaoLocal()) return;
    }
    carregarTudo(contexto.user, contexto.membro).then(avisarRemoto).catch((err) => definirStatus('erro', traduzir(err)));
  });

  function desligar() {
    clearTimeout(timerSync);
    if (canal) { sb.removeChannel(canal); canal = null; }
    contexto = null;
    espelho = null;
    HC.arquivos = HC.arquivosLocal;
    store.desconectarNuvem();
  }

  /* ------------------------------------------------------------------------
     ARQUIVOS DO COFRE (Storage privado) — mesma interface de HC.arquivos
     ------------------------------------------------------------------------ */
  const nomeArquivo = (id) => String(id || '').split('/').pop() || util.uid('arq');

  const arquivosNuvem = {
    LIMITE_BYTES: 25 * 1024 * 1024,
    async salvar(arquivo, opcoes) {
      const op = opcoes || {};
      const escopo = op.escopo === contexto.membro.slot ? op.escopo : 'casal';
      const caminho = `${contexto.familia.id}/${escopo}/${op.id ? nomeArquivo(op.id) : util.uid('arq')}`;
      const mime = arquivo.type || 'application/octet-stream';
      const { error } = await sb.storage.from(BUCKET).upload(caminho, arquivo, { contentType: mime, upsert: true });
      if (error) throw new Error(traduzir(error));
      return { id: caminho, nome: String(op.nome || arquivo.name || 'arquivo'), mime, tamanho: arquivo.size || 0 };
    },
    async obter(id) {
      if (!id || !String(id).includes('/')) return null; // arquivo que ficou no navegador (modo local)
      const { data, error } = await sb.storage.from(BUCKET).download(id);
      if (error) return null;
      return data;
    },
    async remover(id) {
      if (!id || !String(id).includes('/')) return;
      await sb.storage.from(BUCKET).remove([id]);
    },
    async mover(id, escopo) {
      const partes = String(id || '').split('/');
      if (partes.length !== 3 || partes[1] === escopo) return id;
      const destino = `${partes[0]}/${escopo}/${partes[2]}`;
      const { error } = await sb.storage.from(BUCKET).move(id, destino);
      if (error) throw new Error(traduzir(error));
      return destino;
    },
    listarIds: () => Promise.resolve([]),
    espaco: () => Promise.resolve(null),
  };

  /* ------------------------------------------------------------------------
     MIGRAÇÃO: traz o que estava no modo local deste navegador
     ------------------------------------------------------------------------ */
  nuvem.temDadosLocais = () => {
    const l = store.dadosLocais();
    return Boolean(l && (l.contas.length || l.transacoes.length || l.documentos.length || l.entidades.length));
  };

  /** Copia os dados locais para a família (o que é do casal + o pessoal de quem está logado). */
  nuvem.importarDadosLocais = async () => {
    const local = store.dadosLocais();
    if (!local || !contexto || !contexto.membro) return { importados: 0, pulados: 0, arquivos: 0 };
    const slot = contexto.membro.slot;
    const pode = (escopo) => escopo === 'casal' || escopo === slot;
    const atual = store.dados;
    const existe = (lista) => new Set(lista.map((x) => x.id));
    let pulados = 0;
    let arquivos = 0;

    const contas = local.contas.filter((c) => !existe(atual.contas).has(c.id) && (pode(c.dono) || (pulados++, false)));
    const idsContas = new Set(atual.contas.map((c) => c.id).concat(contas.map((c) => c.id)));
    const entidades = local.entidades.filter((e) => !existe(atual.entidades).has(e.id) && (pode(e.escopo) || (pulados++, false)));
    const transacoes = local.transacoes.filter((t) => {
      if (existe(atual.transacoes).has(t.id)) return false;
      const ok = pode(t.escopo) && idsContas.has(t.contaId) && (!t.contaDestinoId || idsContas.has(t.contaDestinoId));
      if (!ok) pulados += 1;
      return ok;
    });
    const documentos = [];
    for (const doc of local.documentos) {
      if (existe(atual.documentos).has(doc.id)) continue;
      if (!pode(doc.escopo)) { pulados += 1; continue; }
      const copia = Object.assign({}, doc);
      if (copia.arquivo) {
        const blob = await HC.arquivosLocal.obter(copia.arquivo.id).catch(() => null);
        copia.arquivo = blob ? await arquivosNuvem.salvar(blob, { nome: copia.arquivo.nome, escopo: copia.escopo }) : null;
        if (blob) arquivos += 1;
      }
      documentos.push(copia);
    }

    store.aplicarRemoto((d) => {
      d.contas.push(...contas);
      d.entidades.push(...entidades);
      d.transacoes.push(...transacoes);
      d.documentos.push(...documentos);
      d.regras = Object.assign({}, local.regras, d.regras);
      ['casal', slot].forEach((k) => {
        if (!d.config.metaMensal[k] && local.config.metaMensal[k]) d.config.metaMensal[k] = local.config.metaMensal[k];
      });
    });
    agendarSync();
    await nuvem.sincronizarAgora();
    return { importados: contas.length + entidades.length + transacoes.length + documentos.length, pulados, arquivos };
  };
})();
