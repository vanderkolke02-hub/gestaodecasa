/* ==========================================================================
   HOME CENTER — NÚCLEO
   --------------------------------------------------------------------------
   1. Utilitários (datas, dinheiro em centavos, texto)
   2. Catálogos (categorias, tipos de conta e de entidade)
   3. Camada de dados (HC.store) — a ÚNICA parte que sabe onde os dados moram.
      Hoje: localStorage deste navegador. Depois: Supabase/Postgres — basta
      reescrever carregar()/persistir() mantendo a mesma interface.
   4. Componentes de interface compartilhados (modal, confirmação, campos)
   ========================================================================== */
(function () {
  'use strict';

  const HC = (window.HC = window.HC || {});

  /* ------------------------------------------------------------------------
     1. UTILITÁRIOS
     ------------------------------------------------------------------------ */
  const util = {};

  util.esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  util.semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '');
  util.norm = (s) => util.semAcento(s).toLowerCase().replace(/\s+/g, ' ').trim();
  util.uid = (prefixo) => `${prefixo || 'id'}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  // Datas sempre como texto local 'AAAA-MM-DD' (sem fuso horário envolvido)
  const pad = (n) => String(n).padStart(2, '0');
  util.pad = pad;
  util.isoDe = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  util.hoje = () => util.isoDe(new Date());
  util.dataDe = (iso) => {
    const [y, m, d] = String(iso).split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  util.validaISO = (s) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    return util.isoDe(util.dataDe(s)) === s;
  };
  util.addDias = (iso, n) => {
    const d = util.dataDe(iso);
    d.setDate(d.getDate() + n);
    return util.isoDe(d);
  };
  util.diffDias = (a, b) => {
    const [y1, m1, d1] = a.split('-').map(Number);
    const [y2, m2, d2] = b.split('-').map(Number);
    return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86400000);
  };
  util.mesDe = (iso) => String(iso).slice(0, 7);

  /** Feriados nacionais do ano (fixos + Sexta-feira Santa), em AAAA-MM-DD. */
  /** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher), em AAAA-MM-DD. */
  util.pascoa = (ano) => {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    return `${ano}-${pad(mes)}-${pad(dia)}`;
  };
  util.feriadosNacionais = (ano) => ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']
    .map((md) => `${ano}-${md}`)
    .concat(util.addDias(util.pascoa(ano), -2)); // Sexta-feira Santa
  /** Dias úteis do mês (seg–sex, ou seg–sáb), sem os feriados (padrão: só os nacionais). */
  util.diasUteis = (mes, comSabado, listaFeriados) => {
    const [y, m] = mes.split('-').map(Number);
    const feriados = new Set(listaFeriados || util.feriadosNacionais(y));
    const total = new Date(y, m, 0).getDate();
    let n = 0;
    for (let dia = 1; dia <= total; dia += 1) {
      const sem = new Date(y, m - 1, dia).getDay();
      if (sem === 0 || (sem === 6 && !comSabado)) continue;
      if (feriados.has(`${mes}-${pad(dia)}`)) continue;
      n += 1;
    }
    return n;
  };
  util.mesAtual = () => util.hoje().slice(0, 7);
  util.addMeses = (mes, n) => {
    const [y, m] = mes.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  };
  util.ultimoDiaMes = (mes) => util.addDias(`${util.addMeses(mes, 1)}-01`, -1);

  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  util.nomeMes = (mes) => {
    const [y, m] = mes.split('-').map(Number);
    const nome = MESES[m - 1] || '';
    return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${y}`;
  };
  util.fmtData = (iso) => {
    const [y, m, d] = String(iso).split('-');
    return `${d}/${m}/${y}`;
  };
  util.rotuloDia = (iso, comAno) => {
    const dif = util.diffDias(util.hoje(), iso);
    const opcoes = { weekday: 'short', day: '2-digit', month: 'short' };
    if (comAno) opcoes.year = 'numeric';
    const base = util.dataDe(iso).toLocaleDateString('pt-BR', opcoes).replace(/\./g, '');
    if (dif === 0) return `Hoje · ${base}`;
    if (dif === 1) return `Ontem · ${base}`;
    return base;
  };
  util.rotuloDataCurta = (iso) => {
    const dif = util.diffDias(util.hoje(), iso);
    if (dif === 0) return 'Hoje';
    if (dif === 1) return 'Ontem';
    return util.fmtData(iso).slice(0, 5);
  };

  // Dinheiro sempre em CENTAVOS inteiros (evita erro de arredondamento)
  const fmtMoeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  util.brl = (centavos) => fmtMoeda.format((Number(centavos) || 0) / 100);
  util.centavosParaTexto = (c) => ((Number(c) || 0) / 100).toFixed(2).replace('.', ',');

  /* Campos de dinheiro (data-dinheiro): digita só os números e os centavos se ajeitam
     sozinhos — 2 → 0,02 · 28 → 0,28 · 2818 → 28,18 · 450000 → 4.500,00. "-" deixa negativo. */
  const fmtCampo = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  util.mascaraDinheiro = (el, colado) => {
    const negativo = el.value.includes('-');
    let centavos;
    if (colado) centavos = Math.abs(util.lerValor(el.value) || 0);
    else {
      const digitos = el.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 13);
      centavos = digitos ? Number(digitos) : 0;
    }
    el.value = centavos ? `${negativo ? '-' : ''}${fmtCampo.format(centavos / 100)}` : (negativo ? '-' : '');
    try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* alguns tipos não deixam */ }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('input', (ev) => {
      const el = ev.target;
      if (el && el.matches && el.matches('input[data-dinheiro]')) util.mascaraDinheiro(el, ev.inputType === 'insertFromPaste' || ev.inputType === 'insertFromDrop');
    }, true);
    // Valores que já vêm preenchidos (ex.: 4500,00) ganham o ponto do milhar ao focar
    document.addEventListener('focusin', (ev) => {
      const el = ev.target;
      if (el && el.matches && el.matches('input[data-dinheiro]') && el.value) util.mascaraDinheiro(el, true);
    });
  }

  /** Lê "1.234,56", "1234.56", "-45,90", "R$ 45", "45,90 D", "(45,90)" → centavos (inteiro) ou null. */
  util.lerValor = (texto) => {
    if (texto == null) return null;
    const original = String(texto).trim();
    if (!original) return null;
    let s = original.replace(/r\$/gi, '').replace(/\s/g, '').replace(/[^\d,.+-]/g, '');
    if (!/\d/.test(s)) return null;
    const negativo = s.startsWith('-') || s.endsWith('-') || /^\(.*\)$/.test(original) || /\d\s*D$/i.test(original);
    s = s.replace(/[+-]/g, '');
    const ultVirgula = s.lastIndexOf(',');
    const ultPonto = s.lastIndexOf('.');
    if (ultVirgula > -1 && ultPonto > -1) {
      s = ultVirgula > ultPonto ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    } else if (ultVirgula > -1) {
      const partes = s.split(',');
      s = partes.length > 2 ? partes.join('') : s.replace(',', '.');
    } else if (ultPonto > -1) {
      const partes = s.split('.');
      // Dinheiro tem no máximo 2 casas: "1.234" ou "1.234.567" = milhar
      if (partes.length > 2 || partes[partes.length - 1].length === 3) s = partes.join('');
    }
    const n = parseFloat(s);
    if (!isFinite(n)) return null;
    const c = Math.round(n * 100);
    return negativo ? -c : c;
  };

  const PALAVRAS_RUIDO = /\b(pag|pg|pgto|pagto|pix|compra|compras|debito|credito|cartao|elo|visa|master|mastercard|parcela|parc|ted|doc|transf|transferencia|ec|mp|pagseguro|sumup|stone|cielo|rede|enviado|enviada|recebido|recebida|de|da|do|das|dos|em|no|na|com)\b\*?/g;

  /** Chave curta e estável de uma descrição (para aprender categorias). */
  util.chaveDescricao = (s) => util.norm(s)
    .replace(/\d+/g, ' ')
    .replace(PALAVRAS_RUIDO, ' ')
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length > 1)
    .slice(0, 3)
    .join(' ');

  /** Palavras relevantes de uma descrição (para comparar extrato x lançamento). */
  util.palavras = (s) => util.norm(s)
    .replace(PALAVRAS_RUIDO, ' ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(' ')
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));

  HC.util = util;

  /* ------------------------------------------------------------------------
     2. CATÁLOGOS
     ------------------------------------------------------------------------ */
  const CATEGORIAS = {
    despesa: [
      { id: 'mercado', nome: 'Mercado' },
      { id: 'alimentacao', nome: 'Restaurantes e delivery' },
      { id: 'moradia', nome: 'Moradia' },
      { id: 'contas_casa', nome: 'Contas da casa' },
      { id: 'casa', nome: 'Casa e manutenção' },
      { id: 'combustivel', nome: 'Combustível' },
      { id: 'carro', nome: 'Carro e manutenção' },
      { id: 'transporte', nome: 'Transporte e apps' },
      { id: 'saude', nome: 'Saúde' },
      { id: 'pet', nome: 'Pet' },
      { id: 'educacao', nome: 'Educação' },
      { id: 'lazer', nome: 'Lazer e viagens' },
      { id: 'assinaturas', nome: 'Assinaturas' },
      { id: 'compras', nome: 'Compras e vestuário' },
      { id: 'cuidados', nome: 'Cuidados pessoais' },
      { id: 'presentes', nome: 'Presentes' },
      { id: 'impostos', nome: 'Impostos e tarifas' },
      { id: 'outros', nome: 'Outros gastos' },
    ],
    receita: [
      { id: 'salario', nome: 'Salário' },
      { id: 'renda_extra', nome: 'Renda extra' },
      { id: 'rendimentos', nome: 'Rendimentos' },
      { id: 'reembolso', nome: 'Reembolsos e estornos' },
      { id: 'beneficios', nome: 'Vale e benefícios' },
      { id: 'outras_receitas', nome: 'Outras entradas' },
    ],
  };

  // Ordem importa: a primeira regra que casar define a categoria
  const PALAVRAS_CATEGORIA = {
    despesa: [
      ['pet', /\bpet\b|petz|cobasi|petshop|racao|veterinari|\bvet\b|banho e tosa/],
      ['combustivel', /posto|shell|ipiranga|petrobras|gasolina|etanol|combustivel|abasteci|diesel/],
      ['assinaturas', /netflix|spotify|prime video|amazon prime|disney|hbo|\bmax\b|youtube|icloud|google one|globoplay|deezer|apple\.com|chatgpt|openai|assinatura/],
      ['mercado', /mercad(?!o ?livre|o ?pago)|supermerc|atacad|assai|carrefour|pao de acucar|hortifrut|sacolao|\bfeira\b|mercearia|acougue/],
      ['alimentacao', /ifood|rappi|delivery|restaurante|lanchonete|lanche|pizza|burger|hamburg|sushi|padaria|cafeteria|\bcafe\b|churrasc|acai|almoco|jantar|\bbar\b|sorvet/],
      ['saude', /farmac|drogaria|drogasil|droga raia|\braia\b|pague menos|panvel|pacheco|hospital|clinica|laborat|medic|dentist|odonto|unimed|hapvida|\bamil\b|consulta|exame|psicolog|fisioter/],
      ['contas_casa', /energia|\benel\b|\blight\b|cemig|copel|coelba|celpe|cosern|equatorial|neoenergia|cagece|sabesp|cedae|copasa|embasa|compesa|conta de agua|conta de luz|\bgas\b|ultragaz|liquigas|supergasbras|internet|\bvivo\b|\bclaro\b|\btim\b|\boi\b|brisanet|telefone|celular/],
      ['moradia', /aluguel|condominio|iptu|financiamento imob/],
      ['carro', /oficina|mecanic|auto ?pecas|pneu|alinhamento|balanceamento|lava ?jato|lavagem|revisao|ipva|licenciamento|seguro auto|detran/],
      ['transporte', /\buber\b|\b99\b|99 ?app|99pop|taxi|estacionamento|pedagio|\bmetro\b|onibus|bilhete unico|sem parar|veloe|conectcar|passagem/],
      ['educacao', /escola|colegio|faculdade|universidade|curso|udemy|alura|coursera|livraria|livro|mensalidade escolar|material escolar/],
      ['lazer', /cinema|cinemark|ingresso|sympla|\bshow\b|viagem|hotel|pousada|airbnb|booking|decolar|\blatam\b|\bgol\b|azul linhas|voeazul|parque|teatro|museu/],
      ['compras', /renner|riachuelo|\bc ?& ?a\b|\bcea\b|zara|hering|shein|shopee|mercado ?livre|amazon|magalu|magazine luiza|americanas|casas bahia|centauro|netshoes|nike|adidas|roupa|calcado|sapato/],
      ['casa', /leroy|telhanorte|madeira ?madeira|tok ?stok|camicado|ferragem|material de construcao|construcao|tinta|marcenar|eletricista|encanador|diarista|faxina|lavanderia/],
      ['cuidados', /salao|cabelei|barbearia|barbeiro|manicure|estetica|boticario|natura|sephora|perfumaria|academia|smart ?fit|bluefit/],
      ['presentes', /presente|floricultura|\bflores\b/],
      ['impostos', /darf|\bdas\b|tarifa|anuidade|\biof\b|juros|multa|imposto|\btaxa\b/],
    ],
    receita: [
      ['salario', /salario|folha|proventos|holerite|adiantamento/],
      ['rendimentos', /rendimento|dividendo|\bjcp\b|juros sobre|\bcdb\b|tesouro|resgate/],
      ['reembolso', /reembolso|estorno|devolucao|cashback/],
      ['renda_extra', /freela|freelance|venda|bonus|bonificacao|decimo terceiro|\b13o\b|ferias|\bplr\b/],
    ],
  };

  const TIPOS_CONTA = [
    { id: 'corrente', nome: 'Conta corrente' },
    { id: 'cartao', nome: 'Cartão de crédito' },
    { id: 'poupanca', nome: 'Poupança / reserva' },
    { id: 'carteira', nome: 'Dinheiro / carteira' },
    { id: 'beneficio', nome: 'Vale-refeição / alimentação' },
    { id: 'investimento', nome: 'Investimento' },
  ];

  // Tipos de investimento (aba Investimentos). "re" ajuda a achar o investimento certo pelo extrato.
  const PRODUTOS_INVEST = [
    { id: 'caixinha', nome: 'Caixinha / conta remunerada', cor: '#22d3ee', re: /caixinha|cofrinho|porquinho|guardad|guardar|reserva|\brdb\b|remunerad/ },
    { id: 'poupanca', nome: 'Poupança', cor: '#34d399', re: /poupanca/ },
    { id: 'cdb', nome: 'CDB / LCI / LCA', cor: '#60a5fa', re: /\bcdb\b|\blci\b|\blca\b|\blc\b/ },
    { id: 'tesouro', nome: 'Tesouro Direto', cor: '#fbbf24', re: /tesouro|\bselic\b|\bipca\b|prefixado/ },
    { id: 'fundos', nome: 'Fundos', cor: '#a78bfa', re: /\bfundo|\bfic\b|\bfim\b|multimercado/ },
    { id: 'acoes', nome: 'Ações / FIIs / ETFs', cor: '#f472b6', re: /acoes|\bacao\b|\bfii|\betf|bolsa|corretora|\bb3\b/ },
    { id: 'previdencia', nome: 'Previdência', cor: '#fb923c', re: /previdencia|\bpgbl\b|\bvgbl\b/ },
    { id: 'cripto', nome: 'Cripto', cor: '#facc15', re: /cripto|bitcoin|\bbtc\b|\beth\b|binance/ },
    { id: 'outro', nome: 'Outro', cor: '#94a3b8', re: /$^/ },
  ];

  const TIPOS_ENTIDADE = [
    { id: 'casa', nome: 'Casa / imóvel' },
    { id: 'carro', nome: 'Veículo' },
    { id: 'pet', nome: 'Pet' },
    { id: 'pessoa', nome: 'Pessoa / dependente' },
    { id: 'projeto', nome: 'Projeto / plano' },
    { id: 'caixinha', nome: 'Caixinha / meta' },
  ];

  // Vínculo automático quando existe exatamente uma entidade daquele tipo
  const ENTIDADE_POR_CATEGORIA = {
    combustivel: 'carro', carro: 'carro', pet: 'pet', contas_casa: 'casa', moradia: 'casa', casa: 'casa',
  };

  const ESCOPOS = ['casal', 'perfil1', 'perfil2'];

  // Cofre de Documentos: tipo → antecedência padrão do aviso (dias) e palavras que o identificam
  const TIPOS_DOCUMENTO = [
    { id: 'apolice', nome: 'Apólice de seguro', aviso: 30, icone: 'escudo', re: /apolice|seguro|seguradora|porto seguro|sulamerica|bradesco seguros|allianz|tokio|mapfre|hdi/ },
    { id: 'garantia', nome: 'Garantia / nota de produto', aviso: 30, icone: 'selo', re: /garantia|nota fiscal|\bnf\b|nfe|nf-e|danfe|cupom|eletro|geladeira|televis|\btv\b|notebook|celular|maquina de lavar|ar condicionado/ },
    { id: 'veiculo', nome: 'Veículo (CRLV, IPVA)', aviso: 30, icone: 'carro', re: /crlv|crv|renavam|licenciamento|ipva|dpvat|detran|veiculo|placa/ },
    { id: 'identidade', nome: 'Documento pessoal', aviso: 60, icone: 'id', re: /\bcnh\b|habilitacao|\brg\b|identidade|passaporte|\bcpf\b|titulo de eleitor|certidao/ },
    { id: 'saude', nome: 'Saúde (exame, receita)', aviso: 15, icone: 'pulso', re: /exame|laudo|receita|vacina|hemograma|consulta|atestado|ultrassom|raio ?x|ressonancia|tomografia|veterinari/ },
    { id: 'contrato', nome: 'Contrato', aviso: 60, icone: 'contrato', re: /contrato|aluguel|locacao|termo|acordo|financiamento|consorcio|matricula/ },
    { id: 'imovel', nome: 'Imóvel e contas da casa', aviso: 30, icone: 'casa', re: /iptu|escritura|condominio|imovel|energia|conta de luz|conta de agua|internet/ },
    { id: 'comprovante', nome: 'Comprovante / recibo', aviso: 15, icone: 'recibo', re: /comprovante|recibo|boleto|pix|transferencia|pagamento/ },
    { id: 'outros', nome: 'Outros', aviso: 30, icone: 'arquivo', re: null },
  ];

  HC.CATEGORIAS = CATEGORIAS;
  HC.TIPOS_CONTA = TIPOS_CONTA;
  HC.PRODUTOS_INVEST = PRODUTOS_INVEST;
  HC.TIPOS_ENTIDADE = TIPOS_ENTIDADE;
  HC.TIPOS_DOCUMENTO = TIPOS_DOCUMENTO;
  HC.ESCOPOS = ESCOPOS;

  /* ------------------------------------------------------------------------
     3. CAMADA DE DADOS
     ------------------------------------------------------------------------ */
  const CHAVE = 'home_center_dados_v1';
  const VERSAO = 1;

  const dadosVazios = () => ({
    versao: VERSAO,
    contas: [],
    entidades: [],
    transacoes: [],
    documentos: [],
    lista: [],  // lista de compras (itens)
    notas: [],  // notas fiscais de compra (NFC-e) com os itens e preços
    regras: {},
    config: { metaMensal: { casal: 0, perfil1: 0, perfil2: 0 } },
    atualizadoEm: null,
  });

  function completar(bruto) {
    const d = Object.assign(dadosVazios(), bruto && typeof bruto === 'object' ? bruto : {});
    ['contas', 'entidades', 'transacoes', 'documentos', 'lista', 'notas'].forEach((k) => { if (!Array.isArray(d[k])) d[k] = []; });
    if (!d.regras || typeof d.regras !== 'object') d.regras = {};
    d.config = Object.assign(dadosVazios().config, d.config || {});
    d.config.metaMensal = Object.assign({ casal: 0, perfil1: 0, perfil2: 0 }, d.config.metaMensal || {});
    d.config.feriados = Object.assign({ locais: [], carnaval: false, corpus: false }, d.config.feriados || {});
    if (!Array.isArray(d.config.feriados.locais)) d.config.feriados.locais = [];
    return d;
  }

  let dados = null;
  let erroPersistencia = null;
  let lote = 0;
  const ouvintes = new Set();
  // Modo nuvem (js/hc-nuvem.js): quem grava é o Supabase; o localStorage fica só para o modo local
  let nuvem = null;      // { aoGravar(dados) }
  let slotSessao = null; // 'perfil1' | 'perfil2' do usuário logado (null = modo local)

  function carregar() {
    try {
      const bruto = localStorage.getItem(CHAVE);
      dados = completar(bruto ? JSON.parse(bruto) : null);
    } catch (err) {
      dados = dadosVazios();
      erroPersistencia = err;
    }
    return dados;
  }

  function persistir() {
    dados.atualizadoEm = new Date().toISOString();
    if (nuvem) {
      nuvem.aoGravar(dados);
      return true;
    }
    try {
      localStorage.setItem(CHAVE, JSON.stringify(dados));
      erroPersistencia = null;
      return true;
    } catch (err) {
      erroPersistencia = err;
      console.error('Home Center: não foi possível salvar os dados.', err);
      return false;
    }
  }

  function notificar() {
    ouvintes.forEach((fn) => {
      try { fn(dados); } catch (err) { console.error(err); }
    });
  }

  function mudou() {
    if (lote) return true;
    const ok = persistir();
    notificar();
    return ok;
  }

  const D = () => dados || carregar();

  // Outra aba do navegador alterou os dados → recarrega e avisa a interface
  window.addEventListener('storage', (e) => {
    if (e.key === CHAVE && !nuvem) {
      carregar();
      notificar();
    }
  });

  /** Regras de visibilidade (as 3 camadas do Home Center). */
  const podeVer = (escopo, perfil) => (perfil === 'casal' ? escopo === 'casal' : escopo === 'casal' || escopo === perfil);

  /**
   * Compras do casal feitas numa conta pessoal: guarda o nome da conta no lançamento,
   * para a outra pessoa ver "Cartão Santander de Fulano" sem receber a conta em si.
   * Devolve true se mudou algo.
   */
  function anotarNomesConta(t) {
    let mudouAlgo = false;
    [['contaId', 'contaNome'], ['contaDestinoId', 'contaDestinoNome']].forEach(([campoId, campoNome]) => {
      const c = t[campoId] && D().contas.find((x) => x.id === t[campoId]);
      if (!c) return; // conta que este perfil não enxerga: mantém o nome guardado
      const nome = t.escopo === 'casal' && c.dono !== 'casal' ? c.nome : null;
      if ((t[campoNome] || null) !== nome) {
        if (nome) t[campoNome] = nome; else delete t[campoNome];
        mudouAlgo = true;
      }
    });
    return mudouAlgo;
  }
  const anotarTodosNomesConta = () => D().transacoes.reduce((m, t) => anotarNomesConta(t) || m, false);
  const podeLancar = (escopo, perfil) => (slotSessao
    ? escopo === 'casal' || escopo === slotSessao
    : perfil === 'casal' || escopo === 'casal' || escopo === perfil);

  function efeitoNaConta(t, contaId) {
    if (t.tipo === 'transferencia') {
      if (t.contaId === contaId) return -t.valor;
      if (t.contaDestinoId === contaId) return t.valor;
      return 0;
    }
    if (t.contaId !== contaId) return 0;
    return t.tipo === 'receita' ? t.valor : -t.valor;
  }

  /** Documento apontando para entidade/lançamento que não existe mais → fica sem vínculo. */
  function soltarVinculosOrfaos() {
    const d = D();
    const ents = new Set(d.entidades.map((e) => e.id));
    const txs = new Set(d.transacoes.map((t) => t.id));
    d.documentos.forEach((doc) => {
      if (doc.entidadeId && !ents.has(doc.entidadeId)) doc.entidadeId = null;
      if (doc.transacaoId && !txs.has(doc.transacaoId)) doc.transacaoId = null;
    });
  }

  /** Situação de um documento no Radar de Vencimentos. */
  function situacaoDocumento(doc, hoje) {
    if (!doc.validade) return { chave: 'sem', dias: null };
    const dias = util.diffDias(doc.validade, hoje || util.hoje());
    if (dias < 0) return { chave: 'vencido', dias };
    if (dias <= (Number(doc.avisoDias) || 30)) return { chave: 'proximo', dias };
    return { chave: 'ok', dias };
  }

  /** Ajustes de um investimento (rendimento, aporte/resgate de fora das contas) somados até a data. */
  function somaAjustes(c, ate) {
    const aj = c && c.invest && Array.isArray(c.invest.ajustes) ? c.invest.ajustes : [];
    return aj.reduce((s, a) => s + (!ate || a.data <= ate ? Math.round(Number(a.valor) || 0) : 0), 0);
  }

  function limparInvest(inv) {
    const i = inv && typeof inv === 'object' ? inv : {};
    return {
      produto: PRODUTOS_INVEST.some((p) => p.id === i.produto) ? i.produto : 'outro',
      meta: Math.max(0, Math.round(Number(i.meta) || 0)),
      prazo: /^\d{4}-\d{2}$/.test(i.prazo || '') ? i.prazo : null,
      rentab: String(i.rentab || '').trim().slice(0, 40),
      palavras: String(i.palavras || '').trim().slice(0, 80),
      desde: /^\d{4}-\d{2}$/.test(i.desde || '') ? i.desde : util.mesAtual(),
      ajustes: (Array.isArray(i.ajustes) ? i.ajustes : [])
        .filter((a) => a && util.validaISO(a.data) && Number(a.valor))
        .map((a) => ({
          id: a.id || util.uid('aj'),
          tipo: ['rendimento', 'aporte', 'resgate'].includes(a.tipo) ? a.tipo : 'rendimento',
          valor: Math.round(Number(a.valor)),
          data: a.data,
          obs: String(a.obs || '').trim().slice(0, 80),
        }))
        .sort((a, b) => a.data.localeCompare(b.data)),
    };
  }

  /**
   * Meta de investimento (dentro de uma entidade "caixinha"):
   *   alvo, prazo, ordem, contas (investimentos que somam) e parciais
   *   (nome/dono/saldo de cada investimento, para quem não enxerga a conta —
   *   ex.: a caixinha pessoal de um entrando na meta do casal).
   */
  function limparMeta(m) {
    const parciais = {};
    Object.entries((m && m.parciais) || {}).forEach(([id, x]) => {
      if (!x || typeof x !== 'object') return;
      parciais[id] = {
        nome: String(x.nome || '').slice(0, 60),
        dono: ESCOPOS.includes(x.dono) ? x.dono : 'casal',
        saldo: Math.round(Number(x.saldo) || 0),
        em: x.em || null,
      };
    });
    const contas = Array.from(new Set(Array.isArray(m && m.contas) ? m.contas.filter((id) => typeof id === 'string') : []));
    contas.forEach((id) => { if (!parciais[id]) parciais[id] = { nome: '', dono: 'casal', saldo: 0, em: null }; });
    Object.keys(parciais).forEach((id) => { if (!contas.includes(id)) delete parciais[id]; });
    return {
      alvo: Math.max(0, Math.round(Number(m && m.alvo) || 0)),
      prazo: /^\d{4}-\d{2}$/.test((m && m.prazo) || '') ? m.prazo : null,
      ordem: Math.max(0, Math.round(Number(m && m.ordem) || 0)),
      contas,
      parciais,
    };
  }

  function upsert(lista, item) {
    const i = lista.findIndex((x) => x.id === item.id);
    if (i > -1) lista[i] = item;
    else lista.push(item);
  }

  const store = {
    get dados() { return D(); },
    get erro() { return erroPersistencia; },
    aoMudar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); },

    /** Agrupa várias alterações em uma única gravação/notificação. */
    emLote(fn) {
      lote += 1;
      try { fn(); } finally {
        lote -= 1;
        if (!lote) mudou();
      }
    },

    podeVer,
    efeitoNaConta,

    /* ---------- Sessão / nuvem ---------- */
    get slotSessao() { return slotSessao; },
    /** Escopos que o usuário pode escolher num formulário ("Quem vê"). */
    escoposPermitidos(perfil, atual) {
      let lista;
      if (slotSessao) lista = ['casal', slotSessao];
      else lista = perfil === 'casal' ? ESCOPOS.slice() : ['casal', perfil];
      if (atual && !lista.includes(atual)) lista.push(atual);
      return lista;
    },
    /** Liga o modo nuvem: os dados passam a vir do Supabase e cada gravação é enviada para lá. */
    conectarNuvem(adaptador, slot, bruto) {
      nuvem = adaptador;
      slotSessao = slot;
      dados = completar(bruto);
      // Lançamentos antigos do casal em conta pessoal ainda sem o nome da conta
      if (anotarTodosNomesConta()) mudou();
      else notificar();
    },
    desconectarNuvem() {
      nuvem = null;
      slotSessao = null;
      carregar();
      notificar();
    },
    /** Alteração que veio da nuvem (o outro membro lançou algo): aplica sem reenviar. */
    aplicarRemoto(fn) {
      fn(D());
      notificar();
    },
    /** Dados do modo local deste navegador (para migrar para a nuvem). */
    dadosLocais() {
      try {
        const bruto = localStorage.getItem(CHAVE);
        return bruto ? completar(JSON.parse(bruto)) : null;
      } catch (err) {
        return null;
      }
    },

    /* ---------- Contas ---------- */
    contas: () => D().contas,
    conta: (id) => D().contas.find((c) => c.id === id) || null,
    contasVisiveis: (perfil) => D().contas.filter((c) => podeVer(c.dono, perfil)),
    contasLancaveis: (perfil) => D().contas.filter((c) => podeLancar(c.dono, perfil)),
    investimentos: (perfil) => D().contas.filter((c) => c.tipo === 'investimento' && podeVer(c.dono, perfil)),
    /** Rendimento (ou aporte/resgate de fora das contas) guardado dentro do investimento. */
    ajustarInvestimento(contaId, ajuste) {
      const c = store.conta(contaId);
      if (!c || c.tipo !== 'investimento') return null;
      const inv = Object.assign({}, c.invest);
      inv.ajustes = (inv.ajustes || []).concat([Object.assign({ id: util.uid('aj') }, ajuste)]);
      return store.salvarConta(Object.assign({}, c, { invest: inv }));
    },
    removerAjusteInvestimento(contaId, ajusteId) {
      const c = store.conta(contaId);
      if (!c || !c.invest) return;
      const inv = Object.assign({}, c.invest, { ajustes: (c.invest.ajustes || []).filter((a) => a.id !== ajusteId) });
      store.salvarConta(Object.assign({}, c, { invest: inv }));
    },
    /* ---------- Metas de investimento (do casal ou pessoais) ---------- */
    metas: (perfil) => D().entidades
      .filter((e) => e.tipo === 'caixinha' && e.meta && podeVer(e.escopo, perfil))
      .sort((a, b) => a.meta.ordem - b.meta.ordem || a.nome.localeCompare(b.nome)),
    /** Quanto cada investimento põe na meta: ao vivo se a conta está aqui, senão o último saldo publicado pelo dono. */
    partesMeta(e) {
      const m = e && e.meta;
      if (!m) return [];
      return m.contas.map((id) => {
        const c = D().contas.find((x) => x.id === id);
        if (c) return { contaId: id, nome: c.nome, dono: c.dono, saldo: store.saldoConta(id), aoVivo: true };
        const p = m.parciais[id] || {};
        return { contaId: id, nome: p.nome || 'Investimento', dono: p.dono || 'casal', saldo: p.saldo || 0, aoVivo: false, em: p.em };
      });
    },
    /**
     * Publica o saldo dos investimentos que este aparelho enxerga dentro das metas
     * (para o outro ver o total da meta do casal sem receber a conta pessoal).
     * Também tira da meta investimento que foi apagado.
     */
    atualizarParciaisMetas() {
      const d = D();
      const agora = new Date().toISOString();
      let mudouAlgo = false;
      d.entidades.forEach((e) => {
        if (e.tipo !== 'caixinha' || !e.meta) return;
        if (slotSessao && !podeVer(e.escopo, slotSessao)) return;
        const m = e.meta;
        const manter = [];
        m.contas.forEach((id) => {
          const c = d.contas.find((x) => x.id === id);
          const p = m.parciais[id] || {};
          if (!c) {
            // Conta que eu deveria enxergar e não existe mais → saiu da meta
            const minha = !slotSessao || p.dono === 'casal' || p.dono === slotSessao;
            if (minha && p.em) { mudouAlgo = true; delete m.parciais[id]; return; }
            manter.push(id);
            return;
          }
          manter.push(id);
          const saldo = store.saldoConta(id);
          if (p.saldo !== saldo || p.nome !== c.nome || p.dono !== c.dono) {
            m.parciais[id] = { nome: c.nome, dono: c.dono, saldo, em: agora };
            mudouAlgo = true;
          }
        });
        m.contas = manter;
      });
      if (mudouAlgo) mudou();
      return mudouAlgo;
    },
    usoConta: (id) => D().transacoes.filter((t) => t.contaId === id || t.contaDestinoId === id).length,
    saldoConta(id) {
      const c = store.conta(id);
      if (!c) return 0;
      return D().transacoes.reduce((s, t) => s + efeitoNaConta(t, id), Number(c.saldoInicial) || 0) + somaAjustes(c);
    },
    /** Saldo no fim de um dia (para a evolução dos investimentos). */
    saldoContaAte(id, dataISO) {
      const c = store.conta(id);
      if (!c) return 0;
      return D().transacoes.reduce((s, t) => s + (t.data <= dataISO ? efeitoNaConta(t, id) : 0), Number(c.saldoInicial) || 0)
        + somaAjustes(c, dataISO);
    },
    salvarConta(c) {
      const limpo = {
        id: c.id || util.uid('cta'),
        nome: String(c.nome || '').trim().slice(0, 60) || 'Conta',
        tipo: TIPOS_CONTA.some((t) => t.id === c.tipo) ? c.tipo : 'corrente',
        dono: ESCOPOS.includes(c.dono) ? c.dono : 'casal',
        saldoInicial: Math.round(Number(c.saldoInicial) || 0),
      };
      // Vale: recarga automática todo mês (valor fixo, por dia útil ou os dois somados)
      // valor = por mês (fixo) ou por dia (diario/misto) · fixo = parte fixa do misto
      const r = c.recarga;
      const fixoMisto = r && r.modo === 'misto' ? Math.max(0, Math.round(Number(r.fixo) || 0)) : 0;
      if (limpo.tipo === 'beneficio' && r && ['fixo', 'diario', 'misto'].includes(r.modo) && (Number(r.valor) > 0 || fixoMisto > 0)) {
        limpo.recarga = {
          modo: r.modo,
          valor: Math.max(0, Math.round(Number(r.valor) || 0)),
          fixo: fixoMisto,
          dia: Math.min(31, Math.max(1, Math.round(Number(r.dia) || 1))),
          // Crédito no fim do mês anterior (ex.: 30/11) vale para o mês seguinte (dezembro)
          antecipado: Boolean(r.antecipado),
          sabado: r.modo !== 'fixo' && Boolean(r.sabado),
          ultimoMes: /^\d{4}-\d{2}$/.test(r.ultimoMes || '') ? r.ultimoMes : null,
        };
      }
      if (limpo.tipo === 'investimento') limpo.invest = limparInvest(c.invest);
      // Cartão: dia em que a fatura vence (calendário e previsão do Financeiro)
      const venc = Math.round(Number(c.vencDia) || 0);
      if (limpo.tipo === 'cartao' && venc >= 1 && venc <= 31) limpo.vencDia = venc;
      if (c.exemplo) limpo.exemplo = true;
      upsert(D().contas, limpo);
      anotarTodosNomesConta(); // renomeou ou mudou o dono: atualiza o nome guardado nas compras do casal
      store.atualizarRecargasEstimadas(limpo.id); // mudou valor, dia ou dias: refaz as estimativas ainda pendentes
      mudou();
      return limpo;
    },
    /* ---------- Feriados (da família: nacionais + locais + opcionais) ---------- */
    configFeriados: () => D().config.feriados,
    salvarFeriados(cfg) {
      const limpar = (x) => ({
        data: /^(\d{4}-)?\d{2}-\d{2}$/.test(x.data || '') ? x.data : null,
        nome: String(x.nome || '').trim().slice(0, 60) || 'Feriado',
      });
      D().config.feriados = {
        locais: (Array.isArray(cfg.locais) ? cfg.locais : []).map(limpar).filter((x) => x.data)
          .sort((a, b) => a.data.slice(-5).localeCompare(b.data.slice(-5))),
        carnaval: Boolean(cfg.carnaval),
        corpus: Boolean(cfg.corpus),
        regiao: String(cfg.regiao || '').slice(0, 60),
      };
      store.atualizarRecargasEstimadas(); // feriados mudam os dias úteis das recargas por dia
      mudou();
    },
    /** Todos os feriados do ano que valem para a família, em AAAA-MM-DD. */
    feriados(ano) {
      const cfg = D().config.feriados || {};
      const lista = util.feriadosNacionais(ano);
      (cfg.locais || []).forEach((f) => {
        if (/^\d{2}-\d{2}$/.test(f.data)) lista.push(`${ano}-${f.data}`);           // todo ano
        else if (String(f.data).startsWith(`${ano}-`)) lista.push(f.data);            // só naquele ano
      });
      const pascoa = util.pascoa(ano);
      if (cfg.carnaval) lista.push(util.addDias(pascoa, -48), util.addDias(pascoa, -47)); // segunda e terça
      if (cfg.corpus) lista.push(util.addDias(pascoa, 60));
      return lista;
    },
    /** Quanto o vale recebe num mês: { valor, dias } (dias só no modo diário). */
    valorRecarga(conta, mes) {
      const r = conta && conta.recarga;
      if (!r) return null;
      if (r.modo === 'fixo') return { valor: r.valor, dias: null, fixo: r.valor };
      const dias = util.diasUteis(mes, r.sabado, store.feriados(Number(mes.slice(0, 4))));
      const fixo = r.modo === 'misto' ? (r.fixo || 0) : 0;
      return { valor: fixo + r.valor * dias, dias, fixo, porDia: r.valor };
    },
    /**
     * Lança a recarga dos vales do mês atual quando chega o dia do crédito.
     * Cada mês entra uma vez só (conta.recarga.ultimoMes); apagar o lançamento não o recria.
     * O id é fixo por conta+mês, então os dois logins não duplicam.
     */
    /** Data em que cai o crédito do vale de um mês (o dia é ajustado ao fim do mês: 31 → 30/11). */
    dataCreditoRecarga(r, mesRef) {
      const mesCredito = r.antecipado ? util.addMeses(mesRef, -1) : mesRef;
      const [y, m] = mesCredito.split('-').map(Number);
      return `${mesCredito}-${pad(Math.min(r.dia, new Date(y, m, 0).getDate()))}`;
    },
    /** Meses de referência cuja recarga já deveria ter caído até hoje (no máximo o atual e o seguinte). */
    recargasDevidas(r, hoje) {
      hoje = hoje || util.hoje();
      const mes = util.mesDe(hoje);
      // Normal: só o mês atual, depois do dia do crédito.
      // Antecipado: o atual (creditado no mês passado) e o seguinte, depois do dia do crédito.
      const refs = r.antecipado ? [mes, util.addMeses(mes, 1)] : [mes];
      return refs.filter((ref) => store.dataCreditoRecarga(r, ref) <= hoje);
    },
    /** Já tem crédito deste mês de referência no vale? (a recarga estimada ou um crédito importado do extrato) */
    recargaLancada(contaId, ref) {
      return D().transacoes.some((t) => t.contaId === contaId && util.mesDe(t.data) === ref
        && (t.id === `rec_${contaId}_${ref}` || (t.tipo === 'receita' && t.origem === 'importacao' && t.categoria === 'beneficios')));
    },
    /** Refaz valor, descrição e data das recargas estimadas que ainda estão pendentes (o extrato é quem confirma). */
    atualizarRecargasEstimadas(contaId) {
      lote += 1;
      try {
        D().transacoes.filter((t) => t.origem === 'recarga' && t.status === 'pendente' && (!contaId || t.contaId === contaId)).forEach((t) => {
          const c = D().contas.find((x) => x.id === t.contaId);
          const ref = String(t.id).slice(-7);
          if (!c || !c.recarga || !/^\d{4}-\d{2}$/.test(ref)) return;
          const novo = store.montarRecarga(c, ref);
          if (novo.valor === t.valor && novo.descricao === t.descricao && novo.data === t.data && novo.dataCompra === (t.dataCompra || null)) return;
          store.salvarTransacao(Object.assign({}, t, { valor: novo.valor, descricao: novo.descricao, data: novo.data, dataCompra: novo.dataCompra }));
        });
      } finally {
        lote -= 1;
      }
    },
    montarRecarga(c, ref) {
      const r = c.recarga;
      const calc = store.valorRecarga(c, ref);
      const credito = store.dataCreditoRecarga(r, ref);
      return {
        // Antecipado: conta no mês de referência; a data real do crédito fica guardada
        id: `rec_${c.id}_${ref}`, tipo: 'receita', valor: calc.valor,
        data: r.antecipado ? `${ref}-01` : credito,
        dataCompra: r.antecipado ? credito : null,
        descricao: `Recarga ${c.nome} · ${util.nomeMes(ref).split(' ')[0].toLowerCase()}${calc.dias ? ` (${calc.fixo ? 'fixo + ' : ''}${calc.dias} dias úteis)` : ''}`,
        categoria: 'beneficios', contaId: c.id, escopo: c.dono, autor: c.dono,
        status: 'pendente', origem: 'recarga', obs: 'Valor estimado — o extrato do vale corrige.',
      };
    },
    /** Lança a recarga estimada de um mês de referência (se ainda não houver crédito dele). */
    lancarRecarga(c, ref) {
      const r = c.recarga;
      if (!r || store.recargaLancada(c.id, ref)) return false;
      store.salvarTransacao(store.montarRecarga(c, ref));
      return true;
    },
    gerarRecargas() {
      const hoje = util.hoje();
      let n = 0;
      let mexeu = false;
      lote += 1;
      try {
        D().contas.forEach((c) => {
          const r = c.recarga;
          if (c.tipo !== 'beneficio' || !r || (r.valor <= 0 && !(r.fixo > 0))) return;
          if (slotSessao && !podeVer(c.dono, slotSessao)) return;
          store.recargasDevidas(r, hoje).forEach((ref) => {
            if (r.ultimoMes && r.ultimoMes >= ref) return;
            if (store.lancarRecarga(c, ref)) n += 1;
            r.ultimoMes = ref;
            mexeu = true;
          });
        });
      } finally {
        lote -= 1;
      }
      if (mexeu && !lote) mudou();
      return n;
    },
    removerConta(id) {
      if (store.usoConta(id)) return false;
      D().contas = D().contas.filter((c) => c.id !== id);
      mudou();
      return true;
    },

    /* ---------- Entidades (ativos e dependentes) ---------- */
    entidades: () => D().entidades,
    entidade: (id) => D().entidades.find((e) => e.id === id) || null,
    entidadesVisiveis: (perfil) => D().entidades.filter((e) => podeVer(e.escopo, perfil)),
    entidadesLancaveis: (perfil) => D().entidades.filter((e) => podeLancar(e.escopo, perfil)),
    salvarEntidade(e) {
      const limpo = {
        id: e.id || util.uid('ent'),
        nome: String(e.nome || '').trim().slice(0, 60) || 'Entidade',
        tipo: TIPOS_ENTIDADE.some((t) => t.id === e.tipo) ? e.tipo : 'projeto',
        escopo: ESCOPOS.includes(e.escopo) ? e.escopo : 'casal',
      };
      // Caixinha / meta com valor-alvo (aba Investimentos): guarda a meta junto
      const antes = D().entidades.find((x) => x.id === limpo.id);
      const meta = e.meta === null ? null : (e.meta || (antes && antes.meta)); // null = deixou de ser meta
      if (limpo.tipo === 'caixinha' && meta) limpo.meta = limparMeta(meta);
      if (e.exemplo) limpo.exemplo = true;
      upsert(D().entidades, limpo);
      mudou();
      return limpo;
    },
    removerEntidade(id) {
      const d = D();
      d.entidades = d.entidades.filter((e) => e.id !== id);
      d.transacoes.forEach((t) => { if (t.entidadeId === id) t.entidadeId = null; });
      d.documentos.forEach((doc) => { if (doc.entidadeId === id) doc.entidadeId = null; });
      mudou();
    },
    sugerirEntidade(categoria, perfil) {
      const tipo = ENTIDADE_POR_CATEGORIA[categoria];
      if (!tipo) return null;
      const opcoes = store.entidadesVisiveis(perfil).filter((e) => e.tipo === tipo);
      return opcoes.length === 1 ? opcoes[0] : null;
    },

    /* ---------- Livro-razão ---------- */
    transacoes: () => D().transacoes,
    transacao: (id) => D().transacoes.find((t) => t.id === id) || null,
    transacoesVisiveis: (perfil) => D().transacoes.filter((t) => podeVer(t.escopo, perfil)),
    salvarTransacao(t) {
      const agora = new Date().toISOString();
      const tipo = ['despesa', 'receita', 'transferencia'].includes(t.tipo) ? t.tipo : 'despesa';
      const limpo = {
        id: t.id || util.uid('tx'),
        tipo,
        valor: Math.abs(Math.round(Number(t.valor) || 0)),
        data: util.validaISO(t.data) ? t.data : util.hoje(),
        // Cartão: "data" é o mês da fatura (vencimento); aqui fica a data real da compra
        dataCompra: util.validaISO(t.dataCompra) && t.dataCompra !== t.data ? t.dataCompra : null,
        descricao: String(t.descricao || '').trim().slice(0, 140),
        categoria: tipo === 'transferencia' ? null : (t.categoria || (tipo === 'receita' ? 'outras_receitas' : 'outros')),
        contaId: t.contaId || null,
        contaDestinoId: tipo === 'transferencia' ? (t.contaDestinoId || null) : null,
        entidadeId: tipo === 'transferencia' ? null : (t.entidadeId || null),
        escopo: ESCOPOS.includes(t.escopo) ? t.escopo : 'casal',
        autor: t.autor || 'casal',
        // Quem criou (slot do login: perfil1/perfil2). Não muda quando outra pessoa edita.
        criadoPor: t.criadoPor || ((D().transacoes.find((x) => t.id && x.id === t.id) || {}).criadoPor) || slotSessao || null,
        status: t.status === 'conciliado' ? 'conciliado' : 'pendente',
        origem: t.origem || 'manual',
        importRef: t.importRef || null,
        // Transferência importada pelos dois extratos: importRef é da conta importConta, importRef2 da outra
        importConta: tipo === 'transferencia' ? (t.importConta || null) : null,
        importRef2: tipo === 'transferencia' ? (t.importRef2 || null) : null,
        obs: String(t.obs || '').trim().slice(0, 500),
        criadoEm: t.criadoEm || agora,
        atualizadoEm: agora,
      };
      if (t.exemplo) limpo.exemplo = true;
      if (t.contaNome) limpo.contaNome = t.contaNome;
      if (t.contaDestinoNome) limpo.contaDestinoNome = t.contaDestinoNome;
      anotarNomesConta(limpo);
      upsert(D().transacoes, limpo);
      mudou();
      return limpo;
    },
    removerTransacao(id) {
      D().transacoes = D().transacoes.filter((t) => t.id !== id);
      D().documentos.forEach((doc) => { if (doc.transacaoId === id) doc.transacaoId = null; });
      mudou();
    },
    pendentes: (perfil) => D().transacoes.filter((t) => t.status === 'pendente' && podeVer(t.escopo, perfil)).length,

    /**
     * Divisão do casal: quanto dos gastos do casal é de cada um (perfil1 em %, o perfil2 fica com o resto). Padrão 50/50.
     */
    parteNoCasal(perfil) {
      if (perfil === 'casal') return 1;
      const p1 = Number((D().config.divisaoCasal || {}).perfil1);
      const pct1 = Number.isFinite(p1) && p1 >= 0 && p1 <= 100 ? p1 : 50;
      return (perfil === 'perfil1' ? pct1 : 100 - pct1) / 100;
    },
    definirDivisaoCasal(pctPerfil1) {
      const v = Math.max(0, Math.min(100, Math.round(Number(pctPerfil1))));
      D().config.divisaoCasal = { perfil1: Number.isFinite(v) ? v : 50 };
      mudou();
    },
    /**
     * Quanto um lançamento conta no resultado do perfil:
     *  · Casal: só o que é do casal, inteiro.
     *  · Pessoal: o que é seu, inteiro + a sua parte (50%) dos GASTOS do casal.
     *    Entradas do casal (ex.: Pix da outra pessoa para a conta do casal) não são entrada sua.
     */
    /**
     * Tipo do lançamento como o perfil enxerga. Na visão do casal, transferência de uma conta pessoal
     * para uma conta do casal é entrada do casal (aporte de um dos dois); o caminho inverso é saída.
     */
    tipoNoPerfil(t, perfil) {
      if (!t) return null;
      if (t.tipo !== 'transferencia') return t.tipo;
      if (perfil !== 'casal') return null;
      const de = store.conta(t.contaId);
      const para = store.conta(t.contaDestinoId);
      const doCasal = (c) => Boolean(c && c.dono === 'casal');
      const contaDinheiro = (c) => !c || !['investimento', 'cartao'].includes(c.tipo);
      if (!contaDinheiro(de) || !contaDinheiro(para)) return null; // aplicação e pagamento de fatura não são entrada/saída
      if (doCasal(para) && !doCasal(de)) return 'receita';
      if (doCasal(de) && !doCasal(para)) return 'despesa';
      return null;
    },
    valorNoPerfil(t, perfil) {
      if (!t) return 0;
      if (t.tipo === 'transferencia') return store.tipoNoPerfil(t, perfil) ? t.valor : 0;
      if (perfil === 'casal') return t.escopo === 'casal' ? t.valor : 0;
      if (t.escopo === perfil) return t.valor;
      if (t.escopo === 'casal' && t.tipo === 'despesa') return Math.round(t.valor * store.parteNoCasal(perfil));
      return 0;
    },
    /** Lançamentos que entram no resultado do perfil (o casal também conta o que cada um transferiu para a conta do casal). */
    transacoesDoResultado: (perfil) => D().transacoes.filter((t) => podeVer(t.escopo, perfil)
      || (perfil === 'casal' && t.tipo === 'transferencia' && Boolean(store.tipoNoPerfil(t, 'casal')))),
    /** Contas que são do perfil (no pessoal, só as suas; as do casal ficam na visão do casal). */
    contasDoPerfil: (perfil) => D().contas.filter((c) => (perfil === 'casal' ? c.dono === 'casal' : c.dono === perfil)),

    resumo(perfil, mes) {
      const d = D();
      let entradas = 0;
      let saidas = 0;
      let qtdEntradas = 0;
      let qtdSaidas = 0;
      let pendentes = 0;
      store.transacoesDoResultado(perfil).forEach((t) => {
        if (t.status === 'pendente' && podeVer(t.escopo, perfil)) pendentes += 1;
        if (util.mesDe(t.data) !== mes) return;
        const v = store.valorNoPerfil(t, perfil);
        if (!v) return;
        const tipo = store.tipoNoPerfil(t, perfil);
        if (tipo === 'receita') { entradas += v; qtdEntradas += 1; }
        else if (tipo === 'despesa') { saidas += v; qtdSaidas += 1; }
      });
      const contas = store.contasDoPerfil(perfil).filter((c) => c.tipo !== 'investimento' && c.tipo !== 'cartao'); // investimentos ficam na aba própria
      const saldoContas = contas.reduce((s, c) => s + store.saldoConta(c.id), 0);
      return {
        entradas, saidas, resultado: entradas - saidas, qtdEntradas, qtdSaidas, pendentes,
        saldoContas, qtdContas: contas.length, meta: Number(d.config.metaMensal[perfil]) || 0,
      };
    },

    definirMeta(perfil, centavos) {
      D().config.metaMensal[perfil] = Math.max(0, Math.round(Number(centavos) || 0));
      mudou();
    },

    /* ---------- Categorias (com aprendizado) ---------- */
    /** Categorias do tipo: as fixas + as criadas pela família (antes de "Outros"). */
    categorias(tipo) {
      const t = tipo === 'receita' ? 'receita' : 'despesa';
      const base = CATEGORIAS[t];
      const extras = ((D().config.categoriasExtras || {})[t] || [])
        .filter((c) => c && c.id && c.nome)
        .slice()
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
      return [...base.slice(0, -1), ...extras, base[base.length - 1]];
    },
    nomeCategoria(id) {
      if (!id) return 'Transferência';
      const c = store.categorias('despesa').find((x) => x.id === id) || store.categorias('receita').find((x) => x.id === id);
      return c ? c.nome : 'Outros';
    },
    categoriaDoTipo: (id, tipo) => store.categorias(tipo).some((c) => c.id === id),
    /** Cria (ou reaproveita, se o nome já existe) uma categoria da família. Devolve o id. */
    criarCategoria(nome, tipo) {
      const t = tipo === 'receita' ? 'receita' : 'despesa';
      const limpo = String(nome || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!limpo) return null;
      const existente = store.categorias(t).find((c) => util.norm(c.nome) === util.norm(limpo));
      if (existente) return existente.id;
      const cfg = D().config;
      cfg.categoriasExtras = cfg.categoriasExtras || {};
      cfg.categoriasExtras[t] = cfg.categoriasExtras[t] || [];
      const slug = util.norm(limpo).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'cat';
      const id = `u_${slug}_${Math.random().toString(36).slice(2, 6)}`;
      cfg.categoriasExtras[t].push({ id, nome: limpo });
      mudou();
      return id;
    },
    sugerirCategoria(descricao, tipo) {
      const t = tipo === 'receita' ? 'receita' : 'despesa';
      const aprendida = D().regras[util.chaveDescricao(descricao)];
      if (aprendida && store.categoriaDoTipo(aprendida, t)) return aprendida;
      const texto = util.norm(descricao);
      const regra = PALAVRAS_CATEGORIA[t].find(([, re]) => re.test(texto));
      if (regra) return regra[0];
      return t === 'receita' ? 'outras_receitas' : 'outros';
    },
    aprender(descricao, categoria) {
      const chave = util.chaveDescricao(descricao);
      if (!chave || !categoria || categoria === 'outros' || categoria === 'outras_receitas') return;
      if (D().regras[chave] === categoria) return;
      D().regras[chave] = categoria;
      mudou();
    },

    /* ---------- Cofre de Documentos (metadados; o arquivo em si fica em HC.arquivos) ---------- */
    documentos: () => D().documentos,
    documento: (id) => D().documentos.find((x) => x.id === id) || null,
    documentosVisiveis: (perfil) => D().documentos.filter((x) => podeVer(x.escopo, perfil)),
    documentosDaTransacao: (id) => D().documentos.filter((x) => x.transacaoId === id),
    situacaoDocumento,
    sugerirTipoDocumento(texto) {
      const n = util.norm(texto).replace(/[_.-]+/g, ' ');
      const t = TIPOS_DOCUMENTO.find((x) => x.re && x.re.test(n));
      return t ? t.id : 'outros';
    },
    salvarDocumento(doc) {
      const agora = new Date().toISOString();
      const tipo = TIPOS_DOCUMENTO.some((t) => t.id === doc.tipo) ? doc.tipo : 'outros';
      const padraoAviso = (TIPOS_DOCUMENTO.find((t) => t.id === tipo) || {}).aviso || 30;
      const aviso = Math.round(Number(doc.avisoDias));
      const arq = doc.arquivo && doc.arquivo.id ? {
        id: String(doc.arquivo.id),
        nome: String(doc.arquivo.nome || 'arquivo').slice(0, 160),
        mime: String(doc.arquivo.mime || 'application/octet-stream').slice(0, 100),
        tamanho: Math.max(0, Math.round(Number(doc.arquivo.tamanho) || 0)),
      } : null;
      const valor = Math.round(Number(doc.valor));
      const limpo = {
        id: doc.id || util.uid('doc'),
        titulo: String(doc.titulo || '').trim().slice(0, 120) || (arq ? arq.nome : 'Documento'),
        tipo,
        escopo: ESCOPOS.includes(doc.escopo) ? doc.escopo : 'casal',
        entidadeId: doc.entidadeId && store.entidade(doc.entidadeId) ? doc.entidadeId : null,
        transacaoId: doc.transacaoId && store.transacao(doc.transacaoId) ? doc.transacaoId : null,
        emissao: util.validaISO(doc.emissao) ? doc.emissao : null,
        validade: util.validaISO(doc.validade) ? doc.validade : null,
        avisoDias: aviso > 0 && aviso <= 365 ? aviso : padraoAviso,
        valor: isFinite(valor) && valor > 0 ? valor : null,
        numero: String(doc.numero || '').trim().slice(0, 80),
        obs: String(doc.obs || '').trim().slice(0, 1000),
        arquivo: arq,
        autor: doc.autor || 'casal',
        criadoEm: doc.criadoEm || agora,
        atualizadoEm: agora,
      };
      if (doc.exemplo) limpo.exemplo = true;
      upsert(D().documentos, limpo);
      mudou();
      return limpo;
    },
    removerDocumento(id) {
      D().documentos = D().documentos.filter((x) => x.id !== id);
      mudou();
    },
    /** Documentos com validade, do mais urgente para o mais distante. Só vencidos e próximos se soAlertas. */
    radar(perfil, soAlertas) {
      const hoje = util.hoje();
      return store.documentosVisiveis(perfil)
        .filter((x) => x.validade)
        .map((x) => ({ doc: x, situacao: situacaoDocumento(x, hoje) }))
        .filter((r) => !soAlertas || r.situacao.chave === 'vencido' || r.situacao.chave === 'proximo')
        .sort((a, b) => a.doc.validade.localeCompare(b.doc.validade));
    },
    alertasCofre: (perfil) => store.radar(perfil, true).length,

    /* ---------- Compras: lista e notas fiscais ---------- */
    lista: (perfil) => D().lista.filter((x) => podeVer(x.escopo, perfil)),
    salvarItemLista(it) {
      const agora = new Date().toISOString();
      const existente = it.id ? D().lista.find((x) => x.id === it.id) : null;
      const limpo = {
        id: it.id || util.uid('it'),
        nome: String(it.nome || '').trim().slice(0, 80) || 'Item',
        qtd: String(it.qtd || '').trim().slice(0, 30),
        categoria: String(it.categoria || 'outros').slice(0, 30),
        comprado: Boolean(it.comprado),
        compradoEm: it.comprado ? (it.compradoEm || agora) : null,
        escopo: ESCOPOS.includes(it.escopo) ? it.escopo : 'casal',
        criadoPor: it.criadoPor || (existente && existente.criadoPor) || slotSessao || null,
        criadoEm: it.criadoEm || (existente && existente.criadoEm) || agora,
        atualizadoEm: agora,
      };
      upsert(D().lista, limpo);
      mudou();
      return limpo;
    },
    removerItensLista(ids) {
      const apagar = new Set(ids);
      D().lista = D().lista.filter((x) => !apagar.has(x.id));
      mudou();
    },
    notas: (perfil) => D().notas.filter((x) => podeVer(x.escopo, perfil)),
    nota: (id) => D().notas.find((x) => x.id === id) || null,
    salvarNota(n) {
      const agora = new Date().toISOString();
      const num = (v) => Math.max(0, Math.round(Number(v) || 0));
      const limpo = {
        id: n.id || util.uid('nf'),
        chave: String(n.chave || '').replace(/\D/g, '').slice(0, 44) || null,
        url: String(n.url || '').slice(0, 600) || null,
        mercado: String(n.mercado || '').trim().slice(0, 100) || 'Compra',
        cnpj: String(n.cnpj || '').trim().slice(0, 20) || null,
        data: util.validaISO(n.data) ? n.data : util.hoje(),
        total: num(n.total),
        itens: (Array.isArray(n.itens) ? n.itens : []).slice(0, 400).map((i) => ({
          nome: String(i.nome || '').trim().slice(0, 100) || 'Item',
          // como veio na nota (abreviado) e o produto genérico, para a lista e as comparações
          original: String(i.original || i.nome || '').trim().slice(0, 100),
          produto: String(i.produto || '').trim().slice(0, 60),
          marca: String(i.marca || '').trim().slice(0, 40),
          qtd: Number(i.qtd) > 0 ? Math.round(Number(i.qtd) * 1000) / 1000 : 1,
          unidade: String(i.unidade || 'UN').trim().slice(0, 6).toUpperCase(),
          valorUnit: num(i.valorUnit),
          valorTotal: num(i.valorTotal),
        })),
        transacaoId: n.transacaoId || null,
        escopo: ESCOPOS.includes(n.escopo) ? n.escopo : 'casal',
        criadoPor: n.criadoPor || slotSessao || null,
        criadoEm: n.criadoEm || agora,
        atualizadoEm: agora,
      };
      upsert(D().notas, limpo);
      mudou();
      return limpo;
    },
    removerNota(id) {
      D().notas = D().notas.filter((x) => x.id !== id);
      mudou();
    },
    /* Apelido da loja: vale para todas as notas do mesmo CNPJ (ou do mesmo nome, sem CNPJ) e para as próximas */
    apelidoLoja(cnpj) {
      const lojas = D().config.lojas || {};
      return cnpj ? lojas[String(cnpj).replace(/\D/g, '')] || null : null;
    },
    renomearLoja(nota, nome) {
      nome = String(nome || '').trim().slice(0, 100);
      if (!nome) return 0;
      const cnpj = String(nota.cnpj || '').replace(/\D/g, '');
      if (cnpj) D().config.lojas = Object.assign({}, D().config.lojas || {}, { [cnpj]: nome });
      let n = 0;
      D().notas = D().notas.map((x) => {
        const mesma = cnpj ? String(x.cnpj || '').replace(/\D/g, '') === cnpj : x.mercado === nota.mercado;
        if (!mesma || x.mercado === nome) return x;
        n += 1;
        return Object.assign({}, x, { mercado: nome, atualizadoEm: new Date().toISOString() });
      });
      mudou();
      return n;
    },

    /* ---------- Backup ---------- */
    exportar: () => ({ app: 'home-center', tipo: 'backup', versao: VERSAO, exportadoEm: new Date().toISOString(), dados: D() }),
    importar(obj) {
      const fonte = obj && obj.app === 'home-center' && obj.dados ? obj.dados : obj;
      if (!fonte || !Array.isArray(fonte.transacoes) || !Array.isArray(fonte.contas)) return false;
      const atuais = D();
      dados = completar(JSON.parse(JSON.stringify(fonte)));
      // Backups antigos (antes do Cofre / das Compras) não trazem essas partes: mantém as atuais
      ['documentos', 'lista', 'notas'].forEach((k) => { if (!Array.isArray(fonte[k])) dados[k] = atuais[k]; });
      soltarVinculosOrfaos();
      mudou();
      return true;
    },
    /**
     * Desfaz o que veio de extratos/faturas (de uma conta ou de todas), só no que o perfil vê:
     * apaga os lançamentos importados e devolve os lançados à mão ao estado anterior
     * (pendente, sem vínculo com o extrato e na data original da compra).
     * Com simular=true só conta, sem mudar nada.
     */
    desfazerImportacoes(contaId, perfil, simular) {
      const d = D();
      const daConta = (t) => !contaId || t.contaId === contaId || t.contaDestinoId === contaId;
      // Logado: só mexe no que a própria pessoa criou. Registros antigos (sem criadoPor)
      // contam como de quem estava no perfil ao lançar (ou do casal, antes dos logins).
      const meu = (t) => !slotSessao
        || t.criadoPor === slotSessao
        || (!t.criadoPor && (t.autor === slotSessao || t.autor === 'casal'));
      const alvo = (t) => podeVer(t.escopo, perfil) && daConta(t) && meu(t);
      const apagar = new Set(d.transacoes.filter((t) => alvo(t) && t.origem === 'importacao').map((t) => t.id));
      const reverter = d.transacoes.filter((t) => alvo(t) && !apagar.has(t.id) && (t.importRef || t.dataCompra));
      if (simular) return { apagados: apagar.size, revertidos: reverter.length };
      if (!apagar.size && !reverter.length) return { apagados: 0, revertidos: 0 };
      const agora = new Date().toISOString();
      d.transacoes = d.transacoes
        .filter((t) => !apagar.has(t.id))
        .map((t) => {
          if (!reverter.includes(t)) return t;
          const recarga = t.origem === 'recarga'; // recarga antecipada: fica no mês de referência
          return Object.assign({}, t, {
            status: 'pendente', importRef: null, importRef2: null, importConta: null,
            data: recarga ? t.data : (t.dataCompra || t.data), dataCompra: recarga ? t.dataCompra : null, atualizadoEm: agora,
          });
        });
      d.documentos.forEach((doc) => { if (doc.transacaoId && apagar.has(doc.transacaoId)) doc.transacaoId = null; });
      mudou();
      return { apagados: apagar.size, revertidos: reverter.length };
    },

    /** Apaga o financeiro (contas, entidades, lançamentos). O Cofre fica, só perde os vínculos. */
    apagarTudo() {
      const { documentos, lista, notas } = D();
      dados = dadosVazios();
      Object.assign(dados, { documentos, lista, notas });
      soltarVinculosOrfaos();
      mudou();
    },

    /* ---------- Dados de exemplo ---------- */
    temExemplo: () => D().contas.some((c) => c.exemplo) || D().transacoes.some((t) => t.exemplo),
    removerExemplo() {
      const d = D();
      const antes = d.transacoes.length;
      d.transacoes = d.transacoes.filter((t) => !t.exemplo);
      const emUso = new Set();
      d.transacoes.forEach((t) => { emUso.add(t.contaId); emUso.add(t.contaDestinoId); });
      d.contas = d.contas.filter((c) => !c.exemplo || emUso.has(c.id));
      d.contas.forEach((c) => { delete c.exemplo; });
      const entExemplo = new Set(d.entidades.filter((e) => e.exemplo).map((e) => e.id));
      d.entidades = d.entidades.filter((e) => !e.exemplo);
      d.transacoes.forEach((t) => { if (entExemplo.has(t.entidadeId)) t.entidadeId = null; });
      d.documentos = d.documentos.filter((doc) => !doc.exemplo);
      soltarVinculosOrfaos();
      mudou();
      return antes - d.transacoes.length;
    },
    carregarExemplo(nomes) {
      const p1 = (nomes && nomes.perfil1) || 'Perfil 1';
      const p2 = (nomes && nomes.perfil2) || 'Perfil 2';
      const h = util.hoje();
      const agora = new Date().toISOString();
      const conta = (nome, tipo, dono, saldo) => ({ id: util.uid('cta'), nome, tipo, dono, saldoInicial: Math.round(saldo * 100), exemplo: true });
      const ent = (nome, tipo) => ({ id: util.uid('ent'), nome, tipo, escopo: 'casal', exemplo: true });
      const cConj = conta('Conta Conjunta', 'corrente', 'casal', 8500);
      const cCart = conta('Cartão Casal', 'cartao', 'casal', 0);
      const cP1 = conta(`Conta ${p1}`, 'corrente', 'perfil1', 3200);
      const cP2 = conta(`Conta ${p2}`, 'corrente', 'perfil2', 2700);
      const eCasa = ent('Casa', 'casa');
      const eCarro = ent('Carro', 'carro');
      const ePet = ent('Pet', 'pet');
      const L = (dias, tipo, valor, descricao, categoria, c, escopo, extra) => Object.assign({
        id: util.uid('tx'), tipo, valor: Math.round(valor * 100), data: util.addDias(h, -dias), descricao,
        categoria, contaId: c.id, contaDestinoId: null, entidadeId: null, escopo,
        autor: escopo === 'casal' ? 'perfil1' : escopo, status: dias > 6 ? 'conciliado' : 'pendente',
        origem: 'manual', importRef: null, obs: '', criadoEm: agora, atualizadoEm: agora, exemplo: true,
      }, extra || {});
      const transacoes = [
        L(1, 'despesa', 236.4, 'Supermercado', 'mercado', cCart, 'casal'),
        L(2, 'despesa', 58.9, 'iFood — jantar', 'alimentacao', cCart, 'casal'),
        L(3, 'despesa', 189.73, 'Conta de energia', 'contas_casa', cConj, 'casal', { entidadeId: eCasa.id }),
        L(4, 'despesa', 210, 'Posto — gasolina', 'combustivel', cCart, 'casal', { entidadeId: eCarro.id }),
        L(5, 'despesa', 32.5, 'Uber', 'transporte', cP1, 'perfil1'),
        L(6, 'despesa', 74.9, 'Farmácia', 'saude', cP2, 'perfil2'),
        L(8, 'despesa', 39.9, 'Netflix', 'assinaturas', cCart, 'casal'),
        L(9, 'despesa', 180, 'Veterinário — consulta', 'pet', cConj, 'casal', { entidadeId: ePet.id }),
        L(10, 'despesa', 412.8, 'Atacadão — compra do mês', 'mercado', cCart, 'casal'),
        L(11, 'despesa', 119.9, 'Internet fibra', 'contas_casa', cConj, 'casal', { entidadeId: eCasa.id }),
        L(12, 'despesa', 89, 'Cinema', 'lazer', cCart, 'casal'),
        L(14, 'despesa', 149.9, 'Tênis de corrida', 'compras', cP1, 'perfil1'),
        L(15, 'despesa', 65, 'Salão', 'cuidados', cP2, 'perfil2'),
        L(16, 'despesa', 980, 'Condomínio', 'moradia', cConj, 'casal', { entidadeId: eCasa.id }),
        L(18, 'despesa', 95.3, 'Hortifruti', 'mercado', cCart, 'casal'),
        L(20, 'despesa', 230, 'Posto — gasolina', 'combustivel', cCart, 'casal', { entidadeId: eCarro.id }),
        L(22, 'transferencia', 1450, 'Pagamento da fatura', null, cConj, 'casal', { contaDestinoId: cCart.id }),
        L(24, 'transferencia', 2500, 'Aporte na conta conjunta', null, cP1, 'casal', { contaDestinoId: cConj.id }),
        L(24, 'transferencia', 2500, 'Aporte na conta conjunta', null, cP2, 'casal', { contaDestinoId: cConj.id }),
        L(25, 'receita', 6500, 'Salário', 'salario', cP1, 'perfil1'),
        L(25, 'receita', 5800, 'Salário', 'salario', cP2, 'perfil2'),
        L(33, 'despesa', 398.2, 'Supermercado', 'mercado', cCart, 'casal'),
        L(35, 'despesa', 980, 'Condomínio', 'moradia', cConj, 'casal', { entidadeId: eCasa.id }),
        L(36, 'despesa', 176.4, 'Conta de energia', 'contas_casa', cConj, 'casal', { entidadeId: eCasa.id }),
        L(38, 'despesa', 120, 'Restaurante — aniversário', 'alimentacao', cCart, 'casal'),
        L(40, 'despesa', 205, 'Posto — gasolina', 'combustivel', cCart, 'casal', { entidadeId: eCarro.id }),
        L(45, 'despesa', 39.9, 'Netflix', 'assinaturas', cCart, 'casal'),
        L(55, 'receita', 6500, 'Salário', 'salario', cP1, 'perfil1'),
        L(55, 'receita', 5800, 'Salário', 'salario', cP2, 'perfil2'),
      ];
      const d = D();
      // Na nuvem cada um só grava o que é do casal ou dele mesmo
      const pode = (escopo) => !slotSessao || escopo === 'casal' || escopo === slotSessao;
      const contas = [cConj, cCart, cP1, cP2].filter((c) => pode(c.dono));
      const ids = new Set(contas.map((c) => c.id));
      d.contas.push(...contas);
      d.entidades.push(eCasa, eCarro, ePet);
      d.transacoes.push(...transacoes.filter((t) => pode(t.escopo) && ids.has(t.contaId) && (!t.contaDestinoId || ids.has(t.contaDestinoId))));
      if (!d.config.metaMensal.casal) d.config.metaMensal.casal = 450000;
      mudou();
    },
  };

  HC.store = store;
  carregar();

  /* ------------------------------------------------------------------------
     3b. ARQUIVOS DO COFRE (IndexedDB deste navegador)
     O localStorage só aguenta ~5 MB, então os PDFs e fotos ficam no IndexedDB;
     o HC.store guarda apenas os metadados. Depois: Supabase Storage privado,
     mantendo esta mesma interface (salvar / obter / remover / listarIds).
     ------------------------------------------------------------------------ */
  const BANCO_ARQUIVOS = 'home_center_arquivos';
  const TABELA_ARQUIVOS = 'arquivos';
  let conexaoArquivos = null;

  function abrirBancoArquivos() {
    if (conexaoArquivos) return conexaoArquivos;
    conexaoArquivos = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('Este navegador não oferece IndexedDB.')); return; }
      const req = indexedDB.open(BANCO_ARQUIVOS, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(TABELA_ARQUIVOS)) req.result.createObjectStore(TABELA_ARQUIVOS, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Feche outras abas do Home Center e tente de novo.'));
    });
    conexaoArquivos.catch(() => { conexaoArquivos = null; });
    return conexaoArquivos;
  }

  function operarArquivos(modo, fn) {
    return abrirBancoArquivos().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(TABELA_ARQUIVOS, modo);
      const req = fn(tx.objectStore(TABELA_ARQUIVOS));
      let resultado;
      if (req) req.onsuccess = () => { resultado = req.result; };
      tx.oncomplete = () => resolve(resultado);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Gravação cancelada (espaço insuficiente?).'));
    }));
  }

  HC.arquivos = {
    LIMITE_BYTES: 25 * 1024 * 1024,
    /** Guarda um File/Blob e devolve os metadados { id, nome, mime, tamanho }. opcoes: { id, nome } (restauração de backup). */
    salvar(arquivo, opcoes) {
      const op = opcoes || {};
      const meta = {
        id: op.id || util.uid('arq'),
        nome: String(op.nome || arquivo.name || 'arquivo'),
        mime: arquivo.type || 'application/octet-stream',
        tamanho: arquivo.size || 0,
      };
      return operarArquivos('readwrite', (os) => os.put(Object.assign({ blob: arquivo, criadoEm: new Date().toISOString() }, meta))).then(() => meta);
    },
    /** Blob do arquivo ou null se não estiver neste navegador. */
    obter: (id) => operarArquivos('readonly', (os) => os.get(id)).then((r) => (r ? r.blob : null)),
    remover: (id) => (id ? operarArquivos('readwrite', (os) => os.delete(id)) : Promise.resolve()),
    /** Mudou o escopo do documento: aqui (navegador) o arquivo não muda de lugar. */
    mover: (id) => Promise.resolve(id),
    listarIds: () => operarArquivos('readonly', (os) => os.getAllKeys()).then((ids) => ids || []),
    /** Espaço usado/disponível para o site (estimativa do navegador). */
    espaco: () => (navigator.storage && navigator.storage.estimate ? navigator.storage.estimate() : Promise.resolve(null)),
  };

  HC.arquivosLocal = HC.arquivos; // a nuvem substitui HC.arquivos, mas a migração ainda lê daqui

  util.tamanhoArquivo = (bytes) => {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
    return `${(b / (1024 * 1024)).toFixed(b < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} MB`;
  };

  /* ------------------------------------------------------------------------
     4. COMPONENTES DE INTERFACE
     ------------------------------------------------------------------------ */
  const ui = {};

  const ICONES = {
    mais: '<path d="M12 5v14M5 12h14"/>',
    raio: '<path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z"/>',
    saida: '<path d="M7 17 17 7M8.5 7H17v8.5"/>',
    entrada: '<path d="M17 7 7 17M15.5 17H7V8.5"/>',
    transf: '<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    relogio: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    esq: '<path d="m15 18-6-6 6-6"/>',
    dir: '<path d="m9 18 6-6-6-6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    busca: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    upload: '<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/>',
    download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15"/>',
    lixo: '<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
    elo: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
    arquivo: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    cartao: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19"/>',
    banco: '<path d="M3 10h18L12 4 3 10Z"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
    cofrinho: '<path d="M5 11a7 6 0 0 1 13-2h2v4l-2 1v3h-3v-2h-5v2H7v-3a6 6 0 0 1-2-3Z"/><path d="M15 9.5h.01"/>',
    nota: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.5"/>',
    casa: '<path d="M3 10.5 12 3l9 7.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    carro: '<path d="M5 13 6.8 7.6A2 2 0 0 1 8.7 6.2h6.6a2 2 0 0 1 1.9 1.4L19 13"/><rect x="3" y="13" width="18" height="5.5" rx="2"/>',
    pet: '<circle cx="7" cy="9" r="1.8"/><circle cx="12" cy="6.5" r="1.8"/><circle cx="17" cy="9" r="1.8"/><path d="M8 17c0-2.5 1.8-4.5 4-4.5s4 2 4 4.5c0 1.5-1.2 2.5-2.5 2.5h-3C9.2 19.5 8 18.5 8 17Z"/>',
    pessoa: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 20c1-3.5 3.5-5 6.5-5s5.5 1.5 6.5 5"/>',
    alvo: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1"/>',
    escudo: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z"/>',
    selo: '<circle cx="12" cy="9.5" r="5.5"/><path d="m8.8 14 -1.3 7 4.5-2.5 4.5 2.5-1.3-7"/>',
    id: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="8.5" cy="11" r="2"/><path d="M5.5 16c.6-1.4 1.7-2 3-2s2.4.6 3 2M14 10h4.5M14 13.5h3"/>',
    pulso: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
    contrato: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M8.5 13h7M8.5 16.5h4"/>',
    recibo: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 11.5h6M9 15h3"/>',
    calendario: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    olho: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
    clipe: '<path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>',
    pasta: '<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2.5h6A2.5 2.5 0 0 1 20.5 10v7.5A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5v-10Z"/>',
    carrinho: '<path d="M3 4h2l2.2 10.5a2 2 0 0 0 2 1.5h7.6a2 2 0 0 0 2-1.5L20.5 8H6.2"/><circle cx="10" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>',
    qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h2.5v2.5H14zM18 18h2.5v2.5H18zM14 18.5v2M18 14h2.5"/>',
    camera: '<path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>',
    brilho: '<path d="M12 3.5 13.8 9 19.5 10.5 13.8 12.2 12 18 10.2 12.2 4.5 10.5 10.2 9Z"/><path d="M18.5 3.5v3M17 5h3"/>',
  };

  ui.icone = (nome, classe) => `<svg class="${classe || 'w-4 h-4'}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[nome] || ''}</svg>`;

  // Pilha de modais: Esc fecha sempre o de cima
  const pilhaModais = [];
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pilhaModais.length) {
      e.preventDefault();
      e.stopPropagation();
      pilhaModais[pilhaModais.length - 1]();
    }
  }, true);

  /**
   * Abre um modal de vidro dentro do app (respeita o Modo Privacidade).
   * aoMontar(painel, fechar) recebe o elemento para ligar eventos.
   */
  ui.modal = ({ titulo, subtitulo, corpo, largura, aoMontar, aoFechar }) => {
    const anterior = document.activeElement;
    const fundo = document.createElement('div');
    fundo.className = 'hc-modal-backdrop';
    fundo.innerHTML = `
      <div class="hc-panel hc-modal w-full ${largura || 'max-w-lg'}" role="dialog" aria-modal="true" aria-labelledby="hc-modal-titulo-${pilhaModais.length}">
        <div class="flex items-start justify-between gap-4 mb-5">
          <div class="min-w-0">
            <h2 id="hc-modal-titulo-${pilhaModais.length}" class="text-base sm:text-lg font-bold text-white tracking-tight">${util.esc(titulo)}</h2>
            ${subtitulo ? `<p class="text-xs text-white/55 mt-1 leading-relaxed">${util.esc(subtitulo)}</p>` : ''}
          </div>
          <button type="button" class="hc-icon-btn" data-modal-fechar aria-label="Fechar">${ui.icone('x')}</button>
        </div>
        <div>${corpo}</div>
      </div>`;

    let fechado = false;
    const fechar = () => {
      if (fechado) return;
      fechado = true;
      const i = pilhaModais.indexOf(fechar);
      if (i > -1) pilhaModais.splice(i, 1);
      fundo.remove();
      if (aoFechar) aoFechar();
      if (anterior && typeof anterior.focus === 'function' && document.contains(anterior)) anterior.focus();
    };

    fundo.addEventListener('mousedown', (e) => { if (e.target === fundo) fechar(); });
    fundo.querySelector('[data-modal-fechar]').addEventListener('click', fechar);
    pilhaModais.push(fechar);
    (document.getElementById('app-shell') || document.body).appendChild(fundo);

    const painel = fundo.querySelector('.hc-modal');
    if (aoMontar) aoMontar(painel, fechar);
    const foco = painel.querySelector('[data-foco]') || painel.querySelector('input:not([type="hidden"]):not([disabled]), select, textarea');
    // No celular não foca sozinho: abriria o teclado (e o iPhone dava zoom, deslocando a janela)
    const toque = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (foco && !toque) setTimeout(() => foco.focus(), 40);
    return { painel, fechar };
  };

  /** Confirmação simples. Resolve true/false. */
  ui.confirmar = ({ titulo, mensagem, rotulo, perigo }) => new Promise((resolve) => {
    let respondido = false;
    ui.modal({
      titulo,
      largura: 'max-w-md',
      corpo: `
        <p class="text-sm text-white/70 leading-relaxed">${util.esc(mensagem)}</p>
        <div class="flex justify-end gap-2 mt-6">
          <button type="button" class="hc-btn" data-nao data-foco>Cancelar</button>
          <button type="button" class="hc-btn ${perigo ? 'hc-btn-danger' : 'hc-btn-accent'}" data-sim>${util.esc(rotulo || 'Confirmar')}</button>
        </div>`,
      aoFechar: () => { if (!respondido) { respondido = true; resolve(false); } },
      aoMontar: (painel, fechar) => {
        painel.querySelector('[data-sim]').addEventListener('click', () => { respondido = true; resolve(true); fechar(); });
        painel.querySelector('[data-nao]').addEventListener('click', fechar);
      },
    });
  });

  /** Controle segmentado (pílulas) com <input hidden> para formulários. */
  ui.segmentado = ({ nome, opcoes, valor, cheio, rotulo }) => `
    <div class="hc-seg${cheio ? ' is-full' : ''}" role="group" data-seg="${util.esc(nome)}"${rotulo ? ` aria-label="${util.esc(rotulo)}"` : ''}>
      <input type="hidden" name="${util.esc(nome)}" value="${util.esc(valor)}">
      ${opcoes.map(([v, texto]) => `<button type="button" data-seg-valor="${util.esc(v)}" aria-pressed="${String(v === valor)}">${util.esc(texto)}</button>`).join('')}
    </div>`;

  function aplicarSegmento(grupo, valor) {
    const input = grupo.querySelector('input[type="hidden"]');
    if (!input) return;
    grupo.querySelectorAll('[data-seg-valor]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.segValor === valor)));
    if (input.value !== valor) {
      input.value = valor;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  ui.ligarSegmentados = (raiz) => {
    raiz.querySelectorAll('[data-seg]').forEach((grupo) => {
      grupo.addEventListener('click', (e) => {
        const b = e.target.closest('[data-seg-valor]');
        if (b && grupo.contains(b)) aplicarSegmento(grupo, b.dataset.segValor);
      });
    });
  };

  ui.definirSegmentado = (raiz, nome, valor) => {
    const grupo = raiz.querySelector(`[data-seg="${nome}"]`);
    if (grupo && grupo.querySelector(`[data-seg-valor="${valor}"]`)) aplicarSegmento(grupo, valor);
  };

  /** Lê um arquivo de texto tentando UTF-8 e, se vier com caracteres quebrados, Windows-1252 (comum em bancos). */
  ui.lerArquivoTexto = (arquivo) => {
    const ler = (codificacao) => new Promise((resolve, reject) => {
      const leitor = new FileReader();
      leitor.onload = () => resolve(String(leitor.result || ''));
      leitor.onerror = () => reject(leitor.error);
      leitor.readAsText(arquivo, codificacao);
    });
    return ler('utf-8').then((texto) => (texto.includes('�') ? ler('windows-1252') : texto));
  };

  ui.baixarArquivo = (nome, conteudo, tipo) => {
    const blob = new Blob([conteudo], { type: tipo || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  HC.ui = ui;
})();
