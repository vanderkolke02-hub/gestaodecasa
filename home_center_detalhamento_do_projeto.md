# Home Center — Documento de Conceito, Arquitetura e Design

> Consolidação completa das decisões conceituais, funcionais, visuais e de prototipagem definidas até o momento para a construção da ferramenta de gestão de casal/família **Home Center**.

---

## 1. Visão Geral do Projeto

* **Nome oficial:** Home Center
* **Propósito:** Central de comando única para o casal/família gerenciar finanças, patrimônio, rotina, compras, saúde (humana e pet), veículos, planos a dois, documentos e automação residencial.
* **Estratégia inicial:** Projeto construído **sob medida para uso próprio**, priorizando velocidade de entrega, integrações diretas, baixo custo de infraestrutura e baixo atrito de uso diário (sem burocracia inicial de SaaS comercial).
* **Plataformas-alvo:** Web + iOS + Android, nascendo inicialmente como **Web App responsivo instalável (PWA)** para uso imediato na tela inicial do celular.
* **Modelo de contas (Estilo Netflix):** Uma única conta familiar com perfis individuais e **3 camadas de visibilidade**:
  1. **Individual:** visível apenas para o dono do perfil (gastos pessoais, exames privados, metas individuais).
  2. **Casal (Compartilhado):** contas divididas, investimentos em conjunto, agenda, compras e projetos da casa.
  3. **Ativos / Dependentes:** histórico vinculado a um carro, imóvel ou pet, acessível a ambos independentemente de quem lançou.

---

## 2. Espinha Dorsal Conceitual e Arquitetura

### 2.1 Princípios Estruturais
1. **Financeiro como Fonte Única de Verdade (Livro-Razão):**
   * Nenhum gasto é digitado duas vezes. Toda movimentação entra **uma única vez** no Financeiro e recebe vínculo com uma *Entidade* (`Casa`, `Carro`, `Pet`, `Saúde - Perfil A`, `Projeto X`, etc.).
   * Os demais módulos apenas consomem os valores do Livro-Razão e adicionam camadas técnicas (ex.: a transação da clínica entra no Financeiro; o módulo Saúde anexa o laudo e atualiza a carteira vacinal).
2. **Cofre de Documentos como Camada de Evidências:**
   * Integrado transversalmente a todos os módulos (em vez de ser apenas uma pasta solta).
   * Todo arquivo (PDF ou imagem) é vinculado a uma *Entidade* e/ou *Transação*, indexado por IA e monitorado por um **Radar de Vencimentos**.

### 2.2 As 5 Estruturas-Mãe de Dados
| Estrutura | Responsabilidade |
|---|---|
| **1. Perfis e Escopos** | Controla quem lançou e quem visualiza (`Individual A`, `Individual B`, `Casal`). |
| **2. Entidades / Ativos** | Cadastro central de pessoas, pets, veículos, imóveis, planos/projetos e caixinhas. |
| **3. Livro-Razão (Financeiro)** | Entradas, saídas, transferências e aportes com status (`Pendente` vs. `Conciliado`) e vínculo a Entidades. |
| **4. Cofre de Documentos** | Metadados dos arquivos (tipo, validade, JSON extraído por IA, caminho no storage privado). |
| **5. Extensões Especializadas** | Tabelas específicas de cada módulo (itens da NFC-e, vacinas/exames, leituras de odômetro, kWh de tomadas). |

### 2.3 Direção Técnica Recomendada (Uso Próprio)
* **Frontend:** PWA responsivo instalável em iOS e Android.
* **Backend & Dados:** PostgreSQL com Storage privado e regras de visibilidade por linha/perfil (ex.: Supabase).
* **Captura sem fricção:**
  * **Android:** interceptação de notificações bancárias via webhook.
  * **iOS:** automação via **Atalhos da Apple** (disparada no Apple Pay ou atalho rápido), encaminhamento de e-mails de transação ou Open Finance.
  * **Linguagem Natural / IA:** lançamento rápido por texto, áudio ou foto distribuindo automaticamente os dados entre Financeiro, módulos especializados e Cofre.
* **Automação Residencial (IoT):** integração via API **Tuya / Smart Life** ou **Home Assistant** local.

---

## 3. Escopo Detalhado dos Módulos

### 3.1 Início (Dashboard Unificado)
* Resumo consolidado do escopo ativo (Casal ou Perfil Individual).
* KPIs principais (saldo consolidado, gastos do mês vs. meta, patrimônio/caixinhas e radar de alertas).
* Mapa de acesso rápido a todos os módulos e lista de próximos vencimentos vindos do Cofre.

### 3.2 Financeiro
* Captura automática em tempo real (notificações/atalhos) para ir substituindo a digitação manual.
* Importação de faturas de cartão e extratos usada principalmente como **Motor de Conciliação** (cruza data aproximada, valor e estabelecimento para marcar lançamentos como *Conciliados*, evitar duplicidade e apontar o que escapou).
* Visualização de gastos por categoria e por entidade vinculada.

### 3.3 Investimentos
* Aportes e resgates puxados diretamente do Financeiro (fluxo de caixa).
* Fechamento mensal por saldo real (manual ou leitura de PDF da corretora via IA), evitando divergência de IR/IOF/dias úteis:
  $$\text{Rendimento Líquido} = \text{Saldo Final} - (\text{Saldo Inicial} + \text{Aportes} - \text{Resgates})$$
* **Caixinhas com IA:** ajuste de objetivo, simulação de prazo e recomendações baseadas no padrão real de gastos do casal.

### 3.4 Compras
* Lista de compras inteligente e compartilhada.
* Leitura de **QR Code da NFC-e** (SEFAZ) ou foto de cupom fiscal para "explodir" uma única compra do Financeiro em itens individuais.
* Normalização de nomes de produtos por IA para montar o histórico de **inflação pessoal da casa** (se cada produto aumentou ou diminuiu) e comparação entre mercados.

### 3.5 Saúde & Pet *(Pet como sub-aba integrada)*
* Carteira de vacinação individual para cada membro e para o(s) pet(s), com controle de doses tomadas e alertas de reforço/vermífugos.
* Upload de exames no Cofre com extração de marcadores-chave por IA para comparação em linha do tempo entre anos.
* Controle de gastos anuais com saúde humana e veterinária refletidos automaticamente do Financeiro.

### 3.6 Carros (Manutenções Preventivas)
* Controle de impostos (IPVA, licenciamento), seguro e manutenções no ano.
* Registro leve do odômetro nos abastecimentos para cálculo automático de consumo médio ($\text{km/L}$) e **custo real por km rodado**.
* Alertas de manutenção preventiva pelo critério que vencer primeiro (**tempo** ou **quilometragem**).

### 3.7 Casa & Automação (IoT)
* Histórico de contas de consumo: energia ($\text{kWh}$), água ($\text{m}^3$) e internet, com alerta para desvios atípicos.
* Integração com tomadas inteligentes para medição de consumo elétrico convertido em reais ($\text{R\$}$) com base na tarifa vigente, além de controle remoto e rotinas.

### 3.8 Planos & Projetos (Atividades a Dois)
* Calendário compartilhado de atividades e compromissos do casal.
* Hub de projetos de médio prazo (viagens, reformas, eventos) unindo tarefas (quem faz o quê), datas e orçamento ligado ao Financeiro e às Caixinhas.

### 3.9 Cofre de Documentos
* Repositório unificado de apólices de seguro, garantias de eletrodomésticos, CRLV, contratos, receitas e exames.
* Ingestão inteligente por IA (classificação automática, extração de vigência/valores e busca textual).
* Radar automático de vencimentos (fim de garantia, renovação de seguro, validade de CNH e contratos).

### 3.10 Perfis & Configurações (Estúdio de Design)
* Troca instantânea entre os perfis **Casal**, **Perfil 1** e **Perfil 2** (com nomes personalizáveis).
* Painel de personalização visual ao vivo para calibrar a ferramenta diretamente durante o uso.

---

## 4. Roadmap Sugerido (Construção em Ondas)

| Onda | Módulos | Entregável Prático |
|---|---|---|
| **Onda 1 — Núcleo** | Perfis + Financeiro + Cofre de Documentos | Lançamento rápido, conciliação de faturas/extratos, visão por categoria e guarda de documentos com radar de vencimentos. |
| **Onda 2 — Rotina** | Compras (NFC-e) + Planos e Atividades | Explosão de nota fiscal por QR Code, histórico de preços por produto e planejamento compartilhado de projetos. |
| **Onda 3 — Cuidados & Ativos** | Saúde & Pet + Carros | Carteiras vacinais, exames extraídos por IA, controle de combustível ($\text{km/L}$), impostos e alertas preventivos. |
| **Onda 4 — Patrimônio & IoT** | Investimentos + Casa & Automação | Fechamento mensal de rentabilidade, simulações de caixinhas com IA, contas de consumo e tomadas inteligentes. |

---

## 5. Identidade Visual e Design System

### 5.1 Paleta Oficial
| Token | Cor / Gradiente | Uso Principal |
|---|---|---|
| **Canvas (Fundo Base)** | `#02001A` | Fundo profundo do aplicativo (azul meia-noite) |
| **Superfície Elevada** | `#02002E` | Cards, menus, superfícies em vidro fosco e ícone PWA |
| **Destaque Primário** | `#00FFFF` | Ações principais, estados ativos, ícones e ênfase de dados |
| **Apoio Índigo** | `#3C3F97` | Elementos secundários, gráficos, bordas suaves e iluminação ambiente |
| **Apoio Lavanda** | `#A08FB8` | Contrastes sutis, tags secundárias e diferenciação de perfil |
| **Gradiente 1 (Casal)** | `#00FFFF` $\rightarrow$ `#02002E` | Modo compartilhado e destaques principais |
| **Gradiente 2 (Perfil 2)** | `#02001A` $\rightarrow$ `#A08FB8` | Identificação do Perfil Individual 2 |
| **Gradiente 3 (Perfil 1)** | `#3C3F97` $\rightarrow$ `#02002E` | Identificação do Perfil Individual 1 e cards de ativos |

* **Cores Semânticas Complementares:** Verde-esmeralda (receitas/conciliado/metas), Âmbar (vencimentos/preventivas) e Vermelho-coral (alertas urgentes/desvios).

### 5.2 Tipografia e Marca
* **Display / Wordmark:** *Syncopate* (geométrica larga para **HOME CENTER**).
* **Interface e Dados:** *Plus Jakarta Sans* com `tabular-nums` para alinhamento de valores financeiros.
* **Logo Vetorial (SVG):** Emblema geométrico em ciano integrando o telhado/hub da casa com dois elementos orgânicos representando o casal conectado.

### 5.3 Fundos Animados (WebGL GLSL + Fallback Canvas 2D)
1. **Feixes em Ondas *(Padrão)*:** Camadas simétricas de ondas luminosas fluidas com rastro longo para baixo, perspectiva progressiva em profundidade e partículas sutis (movimento contínuo e limpo, sem distorção pelo cursor).
2. **Malha 3D *(Alternativa)*:** Plano tridimensional de microcélulas entrelaçadas em relevo que ondulam continuamente e se agitam com reflexo ciano ao aproximar o cursor.
3. **Minimalista *(Opção no Dashboard)*:** Redução de movimento/opacidade para máximo foco operacional.

---

## 6. Experiência e Protótipo Já Construído (`home_center_tela_de_login_e_app_interno.html`)

Todo o conceito visual inicial foi codificado em um protótipo interativo (`home_center_tela_de_login_e_app_interno.html`) contendo:

### 6.1 Tela de Login em Vidro Fosco
* Card translúcido (*glassmorphism*) com reflexo especular dinâmico na superfície e borda reagindo ao ponteiro.
* Seletor deslizante no topo para alternar em tempo real entre **Feixes em Ondas** e **Malha 3D**, além dos botões **Rever abertura** e **Abrir ferramenta**.
* Animação 3D de abertura (`cardReveal3D`) com entrada escalonada dos elementos e botão estilizado com feixe de brilho deslizante em ciano.

### 6.2 Coreografia Cinematográfica de Entrada (6 Atos)
Ao clicar em **Entrar**, o sistema executa uma sequência contínua em WebGL (sem tremor nas ondas):
1. **Ato 1 — Fechamento:** O card de login e as barras superior/inferior recuam em profundidade 3D.
2. **Ato 2 — Vórtex:** As ondas do fundo giram e se condensam em um anel espiralado multi-fitas em ciano, índigo e lavanda.
3. **Ato 3 — Gota caindo:** O vórtex colapsa em uma gota luminosa branco-ciano que cai em aceleração até o chão deixando rastro azul-elétrico.
4. **Ato 4 — Impacto e Círculo:** O toque no chão abre um arco luminoso inferior em "U" que sobe simetricamente até fechar um círculo completo.
5. **Ato 5 — Retorno Líquido e Anel 3D:** Surge uma forma líquida (*metaball*) na base interna que se estica e desprende até o centro enquanto o anel externo inclina em perspectiva 3D.
6. **Ato 6 — Revelação da Logo:** Um bloom ciano revela o emblema e o wordmark **HOME CENTER**, liberando em seguida a tela de escolha de perfil (**Casal**, **Perfil 1**, **Perfil 2**).

### 6.3 Ferramenta Interna (App Shell + Barra Lateral)
* **Barra lateral flutuante em vidro fosco** seguindo a referência visual:
  * Alternância entre **modo expandido** e **modo recolhido em pílula vertical estreita** (com tooltips no hover).
  * Traço vertical brilhante na borda esquerda e glow radial saindo atrás do ícone do módulo ativo.
  * Badges numéricos em pílula e organização em 3 blocos:
    * *Bloco 1:* Início, Financeiro.
    * *Bloco 2:* Investimentos, Compras, Saúde & Pet, Carros, Casa & IoT, Planos, Cofre.
    * *Bloco 3:* Perfis, Configurações.
* **Topbar operacional:** Título e subtítulo do módulo, troca rápida de escopo/perfil com um clique, **Modo Privacidade** (borra valores em `R$`), atalho para o Design Studio e botão de saída para o login.

### 6.4 Estúdio de Design ao Vivo (em Configurações)
Permite ajustar o visual diretamente na ferramenta com salvamento automático (`localStorage`):
* **Cores:** 6 presets prontos (incluindo *Ciano Home Center* e *Violeta Referência*) + seletores livres de cor primária e cor de apoio (halo).
* **Brilho e Superfícies:** sliders de intensidade do glow, desfoque do vidro (`backdrop-filter`), densidade dos cards, arredondamento e visibilidade das bordas.
* **Barra Lateral:** modo recolhido (pílula), expandir ao passar o mouse e barra acoplada à borda.
* **Fundo e Conforto:** escolha do fundo (*Feixes em Ondas*, *Malha 3D*, *Minimalista*), escurecimento sobre o dashboard, velocidade das ondas, escala tipográfica (*Compacta / Padrão / Confortável*) e *Modo Privacidade*.
* **Exportação:** botão **Copiar tokens JSON** para fixar as configurações escolhidas no projeto e botão **Restaurar padrão**.

---

## 7. Próximos Passos

1. **Calibrar o visual final:** usar o Estúdio de Design em **Configurações** para fechar cores, transparência, glow e estilo da barra lateral (e exportar o JSON de tokens se quiser fixar como padrão).
2. **Construir a Onda 1 funcional:** evoluir primeiro o módulo **Financeiro** (lançamento rápido, filtros por perfil/categoria, importação e simulação de conciliação) integrado ao **Cofre de Documentos**.
3. **Definir a persistência real:** conectar o protótipo a um banco PostgreSQL + Storage privado (como Supabase) para uso real do casal no celular e no navegador.

---

## 8. Status de Implementação

### 8.1 Estrutura de arquivos (sem build — abre direto no navegador)
| Arquivo | Papel |
|---|---|
| `home_center_tela_de_login_e_app_interno.html` | Login, abertura cinematográfica, app shell, Estúdio de Design e estilos dos componentes. |
| `js/hc-core.js` | Núcleo: utilitários (datas, dinheiro em **centavos**), catálogos de categorias/contas/entidades/tipos de documento, **camada de dados `HC.store`**, **arquivos `HC.arquivos` (IndexedDB)** e componentes de UI (modal, confirmação, controles segmentados). |
| `js/hc-financeiro.js` | Módulo Financeiro completo (Onda 1). |
| `js/hc-cofre.js` | Cofre de Documentos + Radar de Vencimentos (Onda 1). |
| `js/hc-compras.js` | Compras: lista do casal (escrita livre, IA separa por seção) e notas fiscais NFC-e pelo QR Code (preços, risca a lista, lança no Financeiro). |

| `js/hc-config.js` | Endereço e chave **anon** do Supabase. Vazio = modo local. **Nunca** a chave `service_role`. |
| `js/hc-nuvem.js` | Modo nuvem: login (Supabase Auth), família/convite, sincronização do `HC.store` com o Postgres, tempo real e arquivos do Cofre no Storage. |
| `supabase/functions/ler-pdf` · `supabase/functions/compras` | Edge Functions (Gemini): ler fatura/extrato em PDF; organizar a lista e ler a NFC-e no site da SEFAZ. Segredo `GEMINI_API_KEY`; *Verify JWT* desligado (a função confere o login). |
| `supabase/migracao-compras.sql` | Tabelas `lista` e `notas` (para quem já tinha rodado o schema antes das Compras). |
| `supabase/schema.sql` | Banco completo (tabelas, regras RLS, funções de família/convite, bucket `cofre`, realtime). Roda uma vez no SQL Editor; pode rodar de novo sem estragar nada. |

* **Dois modos.** Com `hc-config.js` vazio o app funciona como protótipo local: `localStorage` (`home_center_dados_v1`) + IndexedDB (`home_center_arquivos`) e o login é ilustrativo. Preenchido, liga o **modo nuvem (Supabase)** — as telas são as mesmas; só `HC.store` passa a sincronizar e `HC.arquivos` passa a usar o Storage.
* **Login real:** cada pessoa entra com o **próprio e-mail e senha** (criar login, confirmar e-mail, esqueci a senha, "lembrar de mim").
* **Família:** o primeiro a entrar cria a família e vira **titular** (perfil 1). Em *Perfis* ele convida a outra pessoa pelo e-mail; ela cria o login com esse e-mail, confirma e entra direto na família como **membro** (perfil 2). Os nomes dos perfis vêm do nome de cada um.
* **Privacidade garantida pelo banco (RLS):** todo registro (contas, entidades, lançamentos, documentos e arquivos) é do **casal** ou **pessoal**. O pessoal só o dono vê — **nem o titular vê o pessoal do outro**. O do casal os dois veem e editam. Cada um entra no "Meu espaço" (seu + casal) ou em "Só o casal".
* **Tempo real:** o que um lança aparece na tela do outro em segundos. Gravações vão em lote (~0,5 s) e, se a internet cair, são tentadas de novo.
* **Migração:** em *Perfis → Minha conta*, "Trazer para a nuvem" copia os dados do modo local deste navegador (o do casal e o do seu perfil; o pessoal do outro perfil fica de fora).
* **Configuração do Supabase (uma vez):** criar o projeto (região São Paulo) → SQL Editor → rodar `supabase/schema.sql` → Authentication → URL Configuration: *Site URL* e *Redirect URLs* = endereço do GitHub Pages (e `http://localhost:5500` para testes) → manter **Confirm email** ligado (o convite só é aceito com e-mail confirmado) → colar Project URL e chave anon em `js/hc-config.js`.

### 8.2 Financeiro — entregue (Onda 1, parte 1)
* **Lançamento rápido em linguagem natural:** "mercado 230,50 ontem cartão", "+ salário 6.500 dia 5" → interpreta valor, data, conta, escopo (casal/pessoal), categoria (palavras-chave + aprendizado com as correções) e vínculo automático com entidade (combustível → carro, ração → pet, energia → casa).
* **Livro-razão:** saídas, entradas e transferências entre contas; status Pendente/Conciliado (clique no selo alterna); filtros por escopo, categoria, conta, entidade, status e busca em todos os meses.
* **Indicadores:** entradas, saídas vs. meta mensal, resultado do mês e saldo em contas (saldo inicial + movimentações; cartão aparece como "em aberto").
* **Por categoria:** barras de gastos por categoria e por entidade (com comparação ao mês anterior) e entradas por categoria; clique leva aos lançamentos filtrados.
* **Motor de Conciliação:** importa **OFX** e **CSV** (detecta separador e colunas; inverte sinais de faturas tipo Nubank), cruza por valor exato + data (±4 dias) + semelhança de descrição e mostra uma **simulação** antes de gravar: *Encontrados* (viram conciliados), *Novos no extrato* (escolhe quais importar e a categoria) e *Sem correspondência* (pendentes que o banco não mostrou). Reimportar o mesmo arquivo não duplica.
* **Cadastros:** contas/cartões, entidades (casa, veículo, pet, pessoa, projeto, caixinha), meta mensal por escopo, dados de exemplo removíveis e backup.
* **Integração com o shell:** badge da barra lateral = pendentes do escopo ativo; cards *Saldo Consolidado* e *Gastos do Mês* do Início usam dados reais (os demais cards seguem ilustrativos).

### 8.3 Cofre de Documentos — entregue (Onda 1, parte 2)
* **Upload:** arrastar/soltar ou escolher PDFs, fotos e documentos (até 25 MB cada). Um arquivo abre o formulário já preenchido; vários arquivos viram vários documentos de uma vez (título pelo nome do arquivo, tipo sugerido).
* **Metadados:** título, tipo (apólice, garantia, veículo, documento pessoal, saúde, contrato, imóvel, comprovante, outros), quem vê (escopo), vínculo com **entidade** e com **lançamento do Financeiro**, emissão, validade (atalhos +1/+2/+5/+10 anos), antecedência do aviso, valor, número/emissor e observações. Documento sem arquivo também é aceito (ex.: só a validade da CNH).
* **Sugestões automáticas:** o tipo é deduzido do nome do arquivo/título ("apolice", "CRLV", "CNH", "NF-e"...), e o tipo define o aviso padrão (CNH 60 dias, seguro 30...). CNH e exames nascem privados quando se está num perfil individual. Ao escolher um lançamento, emissão, valor e entidade vêm dele.
* **Radar de Vencimentos:** situação *Vencido / Vence em breve (dentro do aviso) / Em dia / Sem validade*; painel lateral no Cofre, **badge do Cofre** na barra lateral e cards **Radar de Vencimentos** e **Próximos Vencimentos** do Início com dados reais.
* **Integração com o Financeiro:** o lançamento editado mostra "Comprovantes no Cofre" com botão **Anexar documento** (já vinculado ao lançamento); a linha do livro-razão ganha um clipe quando há comprovante. Excluir lançamento ou entidade solta o vínculo, sem apagar o documento. "Apagar dados financeiros" não apaga o Cofre.
* **Arquivos:** abrir em nova aba, baixar, trocar ou remover; prévia de imagens no formulário.

### 8.4 Compras — entregue (Onda 2, parte 1)
* **Lista de compras do casal:** escreva vários itens de uma vez ("2 kg de arroz, leite, 12 ovos e detergente"); com login a IA separa nome, quantidade e seção do mercado (sem login, um leitor local faz o básico). Item repetido não duplica; marcar vai para "No carrinho". Aparece na hora para os dois; badge na barra lateral.
* **Nota fiscal pelo QR Code (NFC-e):** câmera do celular (BarcodeDetector ou jsQR), foto do QR ou link colado. A função `compras` abre a nota no site da SEFAZ (só endereços `.gov.br`), lê os produtos (layout padrão do portal; se o estado usar outro, a IA lê a página) e o app mostra para conferir.
* **Ao guardar a nota:** risca da lista o que foi comprado, guarda os preços (busca "Quanto custou?" e "Último: R$ x" em cada item da lista) e, no Financeiro, liga a um lançamento que já existe (mesmo valor, até 3 dias — ex.: veio da fatura) ou lança um gasto novo em *Mercado*.

### 8.5 Próximo passo
1. Usar Financeiro + Cofre com dados reais por alguns dias e anotar ajustes (categorias, tipos de documento, avisos).
2. Ligar o Supabase (seção 8.1), criar os dois logins e trazer os dados locais. Com a nuvem no ar, abre caminho para a captura automática (Android/iOS) e a leitura de documentos por IA.
3. Onda 2: Compras (NFC-e) + Planos & Projetos.