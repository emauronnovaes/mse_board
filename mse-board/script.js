let hoveredCardId = null;
let currentUserName = null;
let currentView = 'kanban';
let isObserver = false;
let currentCalendarMonth = new Date();

// ==========================================
// DEPARTAMENTO ATUAL (multi-quadro num só código)
// ==========================================
// Um único board.html/script.js atende vários departamentos (Programação,
// Planejamento, etc), cada um com seu PRÓPRIO banco de dados no servidor —
// sem misturar dados. O departamento vem da URL: board.html?dept=planejamento
// Se não vier nada, assume "programacao" (mantém links antigos funcionando).
const CURRENT_DEPARTMENT = new URLSearchParams(window.location.search).get('dept') || 'programacao';

const DEPARTMENT_LABELS = {
    programacao: 'Programação',
    planejamento: 'Planejamento',
    escopos_custos: 'Escopos e Custos',
};

// Quadros que funcionam igual ao de Planejamento: coluna "Particular",
// comentários particulares, tarefas recorrentes etc. Escopos e Custos é uma
// cópia do Planejamento (dados separados, mesmas funções).
const DEPARTAMENTOS_COMO_PLANEJAMENTO = ['planejamento', 'escopos_custos'];
const QUADRO_COMO_PLANEJAMENTO = DEPARTAMENTOS_COMO_PLANEJAMENTO.includes(CURRENT_DEPARTMENT);

// ==========================================
// CONEXÃO COM O BACKEND (PHP + MySQL)
// ==========================================
// Estes valores vêm do arquivo .env do backend, entregues por config.js.php
// (window.APP_CONFIG). Inclua <script src="config.js.php"></script> ANTES deste
// arquivo no HTML. O fallback abaixo só serve caso o config.js.php não carregue.
const API_BASE = (window.APP_CONFIG && window.APP_CONFIG.API_BASE) || 'http://localhost/mse_board/mse-backend/api';

// Sessão no servidor: o login (senha ou Portal) devolve um token que vai em
// toda chamada da API (cabeçalho X-Session-Token). Sem ele a API responde 401.
const SESSAO_KEY = 'mse_token';
function tokenDaSessao() {
    try { return localStorage.getItem(SESSAO_KEY) || ''; } catch (e) { return ''; }
}
function cabecalhosDaApi(extra) {
    return { 'X-Session-Token': tokenDaSessao(), ...(extra || {}) };
}

// Login de antes da sessão no servidor (sem token): não vale mais, entra de novo
try {
    if (localStorage.getItem('mse_user') && !tokenDaSessao()) localStorage.removeItem('mse_user');
} catch (e) { /* navegador sem localStorage */ }

// API respondeu 401: sessão vencida/encerrada. Limpa o login e avisa uma vez.
let avisoDeSessaoMostrado = false;
function sessaoExpirou() {
    try {
        localStorage.removeItem('mse_user');
        localStorage.removeItem(SESSAO_KEY);
    } catch (e) { /* nada */ }
    if (avisoDeSessaoMostrado || document.getElementById('loginForm')) return;
    avisoDeSessaoMostrado = true;
    const aviso = document.createElement('div');
    aviso.style.cssText = 'position:fixed;inset:0;z-index:5000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,0.55);padding:16px;font-family:inherit;';
    aviso.innerHTML = `
        <div style="background:#fff;color:#16243c;border-radius:12px;max-width:420px;width:100%;padding:22px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,0.25);">
            <h3 style="margin:0 0 8px;">Sessão encerrada</h3>
            <p style="margin:0 0 16px;font-size:0.92rem;">Por segurança, entre de novo pelo Portal MSE (ou pela tela de login).</p>
            <a href="login.html?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}" style="display:inline-block;background:#2563eb;color:#fff;padding:9px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Ir para o login</a>
        </div>`;
    document.body.appendChild(aviso);
}

// fetch da API com o token da sessão e tratamento do 401
async function apiFetch(url, opcoes) {
    const o = opcoes || {};
    const res = await fetch(url, { ...o, headers: cabecalhosDaApi(o.headers) });
    if (res.status === 401) sessaoExpirou();
    return res;
}

// Monta a URL de um endpoint já incluindo ?dept=... — TODA chamada ao
// backend precisa passar por aqui, senão o servidor não sabe de qual
// departamento (banco de dados) buscar/salvar os dados.
function apiUrl(endpoint) {
    return `${API_BASE}/${endpoint}?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}`;
}

// Monta a URL pra voltar/ir pro board.html, preservando o departamento
// atual (?dept=...) — sem isso, ao sair do login.html o usuário cairia
// sempre no departamento padrão (Programação), mesmo tendo entrado por
// um link de outro departamento.
function boardUrl() {
    return CURRENT_DEPARTMENT === 'programacao' ? 'board.html' : `board.html?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}`;
}

// Onde fica guardada a sessão de quem trocou de perfil (ex: entrou como
// admin@mse.com.br pra mexer no menu de administração). Guardar isso é o que
// permite VOLTAR pro perfil de origem num clique só — sem isso o caminho de
// volta exigiria um token SSO novo do Portal (que expira em 60s) ou a senha
// do perfil, e a pessoa ficava presa na conta de admin.
const PERFIL_ANTERIOR_KEY = 'mse_user_anterior';

// A conta admin@mse.com.br só abre vindo do perfil do Matheus (botão escondido
// dele, que guarda o perfil anterior). Trava de tela: sem sessão no servidor,
// quem souber mexer no navegador ainda contorna — a proteção real é a senha.
const DONO_DA_CONTA_ADMIN = 'matheus.batista@mse.com.br';
function veioDoPerfilDoDono() {
    try {
        const anterior = JSON.parse(localStorage.getItem(PERFIL_ANTERIOR_KEY));
        return !!anterior && anterior.name === DONO_DA_CONTA_ADMIN;
    } catch (e) { return false; }
}

async function fetchBoardStateFromServer() {
    try {
        const res = await apiFetch(apiUrl('get_state.php'));
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const text = await res.text();
        return text ? JSON.parse(text) : {};
    } catch (err) {
        console.error('Não foi possível buscar do servidor MySQL:', err);
        return null; // null = falha; quem chamar decide se usa uma cópia local de reserva
    }
}

async function saveBoardStateToServer(obj) {
    // Ver carregamentoIncompleto: o blob em memória pode estar incompleto,
    // e gravar substituiria o do servidor inteiro. Não é erro — só espera.
    if (carregamentoIncompleto) return true;
    try {
        // Não manda pessoas/post-its no blob — eles agora moram nas tabelas próprias
        const { people, cards, ...rest } = obj;
        await apiFetch(apiUrl('save_state.php'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(rest)
        });
        return true;
    } catch (err) {
        console.error('Não foi possível salvar no servidor MySQL:', err);
        return false;
    }
}

// ==========================================
// API: PESSOAS E POST-ITS (tabelas de verdade)
// ==========================================

async function apiCall(endpoint, body) {
    try {
        const res = await apiFetch(apiUrl(endpoint), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
    } catch (err) {
        console.error(`Falha ao chamar ${endpoint}:`, err);
        if (typeof logError === 'function') {
            logError(
                `Falha ao sincronizar com o servidor (${endpoint})`,
                'Verifique se o Apache e o MySQL estão ligados no XAMPP. Suas alterações ficaram só neste navegador até a conexão voltar.'
            );
        }
        return null;
    }
}

async function fetchPeopleFromServer() {
    try {
        const res = await apiFetch(apiUrl('get_people.php'));
        const text = await res.text();
        if (!res.ok) {
            let details = text;
            try { details = JSON.parse(text).details || JSON.parse(text).error || text; } catch (e) {}
            throw new Error(`HTTP ${res.status} — ${details}`);
        }
        return JSON.parse(text);
    } catch (err) {
        console.error('Não foi possível buscar pessoas do servidor:', err.message || err);
        return null;
    }
}

async function fetchCardsFromServer() {
    try {
        const res = await apiFetch(apiUrl('get_cards.php'));
        const text = await res.text();
        if (!res.ok) {
            let details = text;
            try { details = JSON.parse(text).details || JSON.parse(text).error || text; } catch (e) {}
            throw new Error(`HTTP ${res.status} — ${details}`);
        }
        const cards = JSON.parse(text);
        if (Array.isArray(cards)) cards.forEach(c => marcarPosicaoBase(c));
        return cards;
    } catch (err) {
        console.error('Não foi possível buscar post-its do servidor:', err.message || err);
        return null;
    }
}

function savePersonToServer(person) { return apiCall('save_person.php', person); }
function deletePersonFromServer(id) { return apiCall('delete_person.php', { id }); }

// Evita registrar o mesmo erro repetidamente na Central de Erros a cada
// tentativa de retry (a cada ~6s). Só registra de novo se: (a) o problema foi
// resolvido e aconteceu de novo depois, ou (b) já se passaram 30 minutos
// desde o último aviso — um lembrete periódico de que o problema continua,
// sem virar uma enxurrada de avisos idênticos.
const REAVISAR_ERRO_A_CADA_MS = 60 * 60 * 1000; // 1 hora
const lastLoggedErrorAt = new Map();

function logErrorOnce(key, message, howToFix) {
    const lastLoggedAt = lastLoggedErrorAt.get(key);
    if (lastLoggedAt && (Date.now() - lastLoggedAt) < REAVISAR_ERRO_A_CADA_MS) return;

    lastLoggedErrorAt.set(key, Date.now());
    if (typeof logError === 'function') {
        logError(message, howToFix);
    }
}

function clearErrorOnce(key) {
    lastLoggedErrorAt.delete(key);
}

// Mesma proteção dos post-its, agora pras pessoas/colunas: se salvar falhar,
// tenta de novo sozinho e nunca deixa a sincronização automática sobrescrever
// ou apagar uma coluna que ainda não confirmou salvar no servidor.
const pendingPersonSaves = new Set();

async function persistPerson(person, attempt = 1) {
    pendingPersonSaves.add(person.id);
    const ok = await savePersonToServer(person);

    if (ok) {
        pendingPersonSaves.delete(person.id);
        clearErrorOnce(`person_${person.id}`);
        return true;
    }

    if (attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
        return persistPerson(person, attempt + 1);
    }

    logErrorOnce(
        `person_${person.id}`,
        `Não foi possível salvar a coluna "${person.name}" no servidor depois de várias tentativas.`,
        'Verifique sua internet/conexão com o servidor. O sistema vai continuar tentando salvar sozinho.'
    );
    return false;
}

async function retryPendingPersonSaves() {
    if (pendingPersonSaves.size === 0) return;
    for (const id of Array.from(pendingPersonSaves)) {
        const person = state.people.find(p => p.id === id);
        if (person) persistPerson(person);
        else pendingPersonSaves.delete(id);
    }
}

// Pessoas/colunas excluídas na tela mas que ainda não confirmaram a exclusão
// no servidor — protege contra a coluna "ressuscitar" sozinha se a exclusão falhar.
const pendingPersonDeletes = new Set();

async function persistPersonDelete(personId, attempt = 1) {
    const ok = await deletePersonFromServer(personId);
    if (ok) {
        pendingPersonDeletes.delete(personId);
        clearErrorOnce(`person_delete_${personId}`);
        return true;
    }
    if (attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
        return persistPersonDelete(personId, attempt + 1);
    }
    logErrorOnce(
        `person_delete_${personId}`,
        'Não foi possível confirmar a exclusão de uma coluna no servidor.',
        'Verifique sua internet/conexão. O sistema vai tentar excluir de novo sozinho.'
    );
    return false;
}

async function retryPendingPersonDeletes() {
    if (pendingPersonDeletes.size === 0) return;
    for (const id of Array.from(pendingPersonDeletes)) {
        persistPersonDelete(id);
    }
}

function saveCardToServer(card) { return apiCall('save_card.php', card); }

// Onde o post-it estava da última vez que o servidor confirmou (coluna/raia).
// Vai junto no salvamento completo: se não mudou, o servidor mantém a posição
// atual do banco — assim uma tela desatualizada não desfaz a movimentação de
// outra pessoa (ver save_card.php).
function marcarPosicaoBase(card, personId, status) {
    if (!card) return;
    // Só texto: chamada errada (ex.: forEach passando índice e a lista) já
    // gravou aqui a própria lista de cards, e aí o salvamento quebrava.
    const texto = v => (typeof v === 'string' || typeof v === 'number') ? String(v) : '';
    card.posicaoBase = { personId: texto(personId) || texto(card.personId), status: texto(status) || texto(card.status) || 'todo' };
}

// Post-its com um salvamento em andamento ou que falhou e está sendo tentado de
// novo. Enquanto o id estiver aqui, a sincronização automática NUNCA sobrescreve
// esse post-it com a versão do servidor — sem isso, se o salvamento falhasse
// (rede instável, servidor lento) e a sincronização automática rodasse logo
// depois (a cada 6s), o post-it sumia ou voltava como estava antes, sem aviso.
const pendingCardSaves = new Set();

async function persistCard(card, attempt = 1) {
    pendingCardSaves.add(card.id);
    const enviado = { personId: card.personId, status: card.status || 'todo' };
    const ok = await saveCardToServer(card);

    if (ok) {
        marcarPosicaoBase(card, enviado.personId, enviado.status);
        pendingCardSaves.delete(card.id);
        clearErrorOnce(`card_${card.id}`);
        return true;
    }

    if (attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
        return persistCard(card, attempt + 1);
    }

    // Falhou depois de várias tentativas: mantém marcado como pendente (protege
    // contra sumir na próxima sincronização) e avisa de forma bem visível.
    // A sincronização automática vai continuar tentando salvar sozinha.
    logErrorOnce(
        `card_${card.id}`,
        `Não foi possível salvar "${card.title}" no servidor depois de várias tentativas.`,
        'Verifique sua internet/conexão com o servidor. O sistema vai continuar tentando salvar sozinho — não fecha essa aba até confirmar.'
    );
    return false;
}

// Tenta salvar de novo qualquer post-it que ainda esteja pendente (falhou antes).
// Chamado a cada ciclo da sincronização automática.
async function retryPendingCardSaves() {
    if (pendingCardSaves.size === 0) return;
    const idsToRetry = Array.from(pendingCardSaves);
    for (const id of idsToRetry) {
        const card = state.cards.find(c => c.id === id);
        if (card) persistCard(card);
        else pendingCardSaves.delete(id); // o post-it não existe mais localmente (foi excluído)
    }
}

// Move um post-it no servidor com o mesmo esquema de proteção: se falhar, marca
// como pendente (protege de "voltar" pro lugar antigo na próxima sincronização)
// e deixa o retryPendingCardSaves tentar de novo sozinho depois (usando o
// salvamento completo, que também grava a coluna/status atual).
async function persistCardMove(cardId, personId, status, completedAt) {
    pendingCardSaves.add(cardId);
    const ok = await moveCardOnServer(cardId, personId, status, completedAt);
    if (ok) {
        const movido = (state.cards || []).find(c => c.id === cardId);
        marcarPosicaoBase(movido, personId, status || (movido && movido.status));
        pendingCardSaves.delete(cardId);
        clearErrorOnce(`card_move_${cardId}`);
        return true;
    }
    logErrorOnce(
        `card_move_${cardId}`,
        'Não foi possível confirmar a movimentação de um post-it no servidor.',
        'Verifique sua internet/conexão. O sistema vai tentar salvar de novo sozinho.'
    );
    return false;
}
function deleteCardFromServer(id, reason) { return apiCall('delete_card.php', { id, reason, deletedBy: currentUserName }); }
function moveCardOnServer(id, personId, status, completedAt) { return apiCall('move_card.php', { id, personId, status, completedAt, movedBy: currentUserName }); }
function reorderPeopleOnServer(orderedIds) { return apiCall('reorder_people.php', { order: orderedIds }); }
function toggleChecklistItemOnServer(cardId, itemIndex, subIndex) { return apiCall('toggle_checklist_item.php', { cardId, itemIndex, subIndex }); }
function addCommentOnServer(cardId, author, text) { return apiCall('add_comment.php', { cardId, author, text }); }

// Marcar um item de checklist e comentar são mudanças pequenas dentro de um
// post-it, mas usam endpoints próprios — se falharem, protege do mesmo jeito
// (marca o post-it como pendente, o que impede a sincronização automática de
// sobrescrever, e deixa o retryPendingCardSaves recuperar depois com um
// salvamento completo, que já leva o checklist/comentário atual).
async function persistChecklistToggle(cardId, itemIndex, subIndex, attempt = 1) {
    pendingCardSaves.add(cardId);
    const ok = await toggleChecklistItemOnServer(cardId, itemIndex, subIndex);
    if (ok) {
        pendingCardSaves.delete(cardId);
        return true;
    }
    if (attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
        return persistChecklistToggle(cardId, itemIndex, subIndex, attempt + 1);
    }
    return false; // fica pendente; retryPendingCardSaves tenta de novo com o post-it inteiro
}

async function persistComment(cardId, author, text, attempt = 1) {
    pendingCardSaves.add(cardId);
    const ok = await addCommentOnServer(cardId, author, text);
    if (ok) {
        pendingCardSaves.delete(cardId);
        return true;
    }
    if (attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
        return persistComment(cardId, author, text, attempt + 1);
    }
    return false; // fica pendente; retryPendingCardSaves tenta de novo com o post-it inteiro
}

// Senhas: o navegador não vê hash nenhum. Conferir, criar e apagar senha
// é tudo no servidor (mse-backend/api/auth.php). Devolve null se a conexão falhar.
async function authCall(action, dados) {
    try {
        const res = await apiFetch(apiUrl('auth.php'), {
            keepalive: true, // o logout da troca de perfil sai antes da página mudar
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ...dados })
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
    } catch (err) {
        console.error('Falha ao falar com o servidor de login:', err);
        return null;
    }
}

// Conta admin fixa (a senha é conferida e guardada só no servidor)
const BOOTSTRAP_ADMIN_EMAIL = 'admin@mse.com.br';

// Perfis que NÃO devem aparecer nas bolinhas de "Conectados", por
// departamento. Continuam com acesso normal ao quadro (colunas, post-its,
// permissões) — só não entram na contagem de gente online.
const PERFIS_OCULTOS_NO_ONLINE = {
    planejamento: ['matheus.batista@mse.com.br'],
    escopos_custos: ['matheus.batista@mse.com.br'],
};

async function ensureBootstrapAdmin() {
    let boardState = await fetchBoardStateFromServer();
    if (boardState === null) {
        // Servidor fora do ar — usa a cópia local só pra não travar a tela de login
        const raw = localStorage.getItem('mse_board_state');
        boardState = raw ? JSON.parse(raw) : {};
    }
    if (!boardState.members) boardState.members = {};
    if (!boardState.knownUsers) boardState.knownUsers = [];

    let changed = false;

    if (!boardState.members[BOOTSTRAP_ADMIN_EMAIL]) {
        boardState.members[BOOTSTRAP_ADMIN_EMAIL] = 'Admin';
        changed = true;
    }
    if (!boardState.knownUsers.includes(BOOTSTRAP_ADMIN_EMAIL)) {
        boardState.knownUsers.push(BOOTSTRAP_ADMIN_EMAIL);
        changed = true;
    }

    if (changed) {
        await saveBoardStateToServer(boardState);
        localStorage.setItem('mse_board_state', JSON.stringify(boardState));
    }
}

// ==========================================
// SSO — login herdado do Portal MSE (via iframe com ?sso=<token>)
// ==========================================

// Mostra o login manual (some com o "Entrando…"). Só é chamado quando o SSO
// não entrou: assim a tela de login é apenas a segunda alternativa.
function revelarLoginManual() {
    const loader = document.getElementById('ssoLoading');
    if (loader) loader.style.display = 'none';
    const card = document.getElementById('loginCard');
    if (card) card.style.display = '';
}

function ssoMensagemDeErro(reason) {
    switch (reason) {
        case 'sem_acesso':
            return 'Seu acesso ao quadro ainda não foi liberado. Peça ao administrador do MSE Board para incluir o seu e-mail.';
        case 'expirado':
        case 'futuro':
            return 'O acesso automático expirou. Volte ao portal e abra o quadro novamente.';
        case 'assinatura':
        case 'formato':
        case 'payload':
            return 'Não foi possível validar o acesso automático (token inválido). Faça login normalmente.';
        case 'config':
            return 'O acesso automático não está configurado no servidor. Avise o administrador.';
        default:
            return 'Não foi possível herdar o login do portal. Faça login normalmente.';
    }
}

// Tenta usar o token ?sso=<token> para entrar sem senha.
// Retorna:
//   'none'         quando não há token na URL
//   'redirecting'  quando já vai navegar (parar o fluxo atual)
//   'ok'           login herdado com sucesso e já estamos na página do quadro
//   'error'        token presente mas inválido/sem acesso
async function tryInheritLoginFromSso() {
    const params = new URLSearchParams(window.location.search);
    const token = params.get('sso');
    if (!token) return 'none';

    // Remove o token da URL para não ficar no histórico nem ser reutilizado
    params.delete('sso');
    const query = params.toString();
    const cleanUrl = window.location.pathname + (query ? '?' + query : '') + window.location.hash;

    try {
        const res = await fetch(apiUrl('sso_login.php'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token })
        });
        const data = await res.json().catch(() => null);

        if (res.ok && data && data.ok) {
            if (data.token) localStorage.setItem(SESSAO_KEY, data.token);
            localStorage.setItem('mse_user', JSON.stringify({
                id: 'sso_' + Date.now(),
                name: data.email,
                role: data.role,
                via: 'sso'
            }));

            // Estamos na tela de login? Então vamos direto pro quadro.
            if (document.getElementById('loginForm')) {
                window.location.replace(boardUrl());
                return 'redirecting';
            }
            // Já estamos no quadro: só limpa a URL e segue o fluxo normal.
            history.replaceState(null, '', cleanUrl);
            return 'ok';
        }

        // Token presente mas recusado
        const reason = (data && data.reason) || 'desconhecido';
        sessionStorage.setItem('mse_sso_error', reason);
        history.replaceState(null, '', cleanUrl);
        return 'error';
    } catch (err) {
        console.error('Falha no SSO:', err);
        sessionStorage.setItem('mse_sso_error', 'rede');
        history.replaceState(null, '', cleanUrl);
        return 'error';
    }
}

// Páginas soltas do Dashboard/Estatísticas: escreve o departamento no
// cabeçalho e propaga o ?dept= nos links de navegação entre elas.
//
// Essas páginas atendem qualquer departamento pelo ?dept= da URL, mas os
// links do topo são fixos no HTML — sem ajustar aqui, sair do Dashboard de
// Planejamento pelas Estatísticas levava pro quadro de Programação calado.
function ajustarCabecalhoDoDashboardSolto() {
    const deptLabel = DEPARTMENT_LABELS[CURRENT_DEPARTMENT] || DEPARTMENT_LABELS.programacao;

    // Nome do departamento ao lado do título ("Dashboard de Entregas")
    const brand = document.querySelector('.standalone-topbar-brand span');
    const nomeDaPagina = brand ? brand.textContent.split('(')[0].trim() : 'Dashboard';
    if (brand && !brand.textContent.includes('(')) {
        brand.textContent = `${nomeDaPagina} (${deptLabel})`;
    }
    // Reescreve o título inteiro em vez de remendar: a regra genérica lá do
    // DOMContentLoaded já tinha mexido nele e o resultado saía embolado
    // ("MSE Board (Planejamento)Dashboard de Entregas — ").
    document.title = `${nomeDaPagina} (${deptLabel}) — MSE Board`;

    // Links do topo carregam o departamento atual junto — SEMPRE escrito,
    // inclusive "programacao". Antes o caso de Programação saía sem
    // parâmetro, o que desfazia o script inline da própria página e deixava
    // o destino tendo que adivinhar o departamento.
    document.querySelectorAll('.standalone-nav-links a').forEach(link => {
        const destino = (link.getAttribute('href') || '').split('?')[0];
        if (!destino || destino.startsWith('http')) return;
        link.href = `${destino}?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}`;
    });
}

// ==========================================
// RELATÓRIO EM PDF — BACKLOG E ENTREGAS
// ==========================================
// Antes, "Imprimir / Salvar PDF" mandava a própria tela pra impressora: saía
// a tela, com filtros, botões e cores de interface. Agora monta um documento
// próprio numa janela à parte, escrito pra papel — cabeçalho com a posição do
// dia, os números em cima, a visão geral agrupada por status e o
// detalhamento por responsável.
//
// Numa janela separada de propósito: o CSS do quadro tem centenas de regras
// pensadas pra tela, e dobrar tudo isso com @media print vira uma briga sem
// fim. Aqui o documento nasce com o estilo dele e mais nada.

// Ordem em que os status aparecem no relatório e na tabela do Dashboard.
// Mantenha as duas iguais: é a mesma leitura em papel e em tela.
const RELATORIO_STATUS = [
    { key: 'todo', label: 'Fazendo' },
    { key: 'afazer', label: 'A Fazer' },
    { key: 'testing', label: 'Em Teste' },
    { key: 'paused', label: 'Pausado' }
];

function relatorioHojeISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// As atividades que entram no relatório: em aberto, não arquivadas e fora
// das abas de "Concluído". O relatório é de backlog — o que já foi entregue
// sai de cena.
function getAtividadesDoRelatorio() {
    return (state.cards || []).filter(card => {
        if (card.archived) return false;
        if (!entraNosDashboards(card)) return false;
        if ((card.status || 'todo') === 'done') return false;
        const pessoa = (state.people || []).find(p => p.id === card.personId);
        if (pessoa && pessoa.isDone) return false;
        // Quem foi escondido nas outras telas também fica fora do relatório
        if (pessoaEstaOculta(card.personId)) return false;
        // Atividades tiradas à mão deste relatório
        if (relatorioAtividadesFora.has(card.id)) return false;
        // Filtros escolhidos na tela
        if (!passaNosFiltrosDoRelatorio(card, relatorioHojeISO())) return false;
        return true;
    });
}

function nomeDoResponsavel(personId) {
    const p = (state.people || []).find(pp => pp.id === personId);
    return p ? p.name : 'Sem responsável';
}

// Ordena por prazo: o que vence antes vem primeiro, e quem não tem prazo vai
// pro fim (sem prazo não é urgente, é indefinido).
function ordenarPorVencimento(a, b) {
    const pa = a.dueDate || '';
    const pb = b.dueDate || '';
    if (pa && pb) return pa.localeCompare(pb) || (a.title || '').localeCompare(b.title || '', 'pt-BR');
    if (pa) return -1;
    if (pb) return 1;
    return (a.title || '').localeCompare(b.title || '', 'pt-BR');
}

// Etiqueta ao lado do prazo. São três situações diferentes que o prazo
// sozinho não conta:
//   - 100% com prazo vencido: o trabalho acabou, só falta dar baixa;
//   - atrasada: passou do prazo e não está pronta;
//   - vence hoje: é hoje que tem que sair.
function situacaoDoPrazo(card, hoje) {
    if (!card.dueDate) return null;
    const pct = getProgress(card).percent;
    if (card.dueDate < hoje) {
        return pct >= 100
            ? { texto: '100% — baixar', classe: 'sit-baixar' }
            : { texto: 'atrasada', classe: 'sit-atrasada' };
    }
    if (card.dueDate === hoje) return { texto: 'vence hoje', classe: 'sit-hoje' };
    return null;
}

function relEscapa(txt) {
    return String(txt == null ? '' : txt)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function relData(iso) {
    if (!iso) return '—';
    const [a, m, d] = iso.split('-');
    return `${d}/${m}/${a}`;
}

// Uma linha da tabela. "comResponsavel" muda entre a visão geral (que mostra
// de quem é) e o detalhamento (onde a pessoa já é o título do bloco).
function relLinha(card, hoje, comResponsavel) {
    const pct = getProgress(card).percent;
    const sit = situacaoDoPrazo(card, hoje);
    const filaSemDono = !(state.people || []).some(p => p.id === card.personId && !p.isDone);

    return `
        <tr>
            ${comResponsavel ? `<td class="rel-resp${filaSemDono ? ' rel-fila' : ''}">${relEscapa(nomeDoResponsavel(card.personId))}</td>` : ''}
            <td class="rel-ativ"><span class="rel-abrir-card" data-ver-card="${relEscapa(card.id)}" title="Clique para ver o card">${relEscapa(card.title || '(sem título)')}</span>${tagsDoRelatorio(card).length
                ? `<div class="rel-tags">${tagsDoRelatorio(card).map(u => `<span class="rel-tag">${relEscapa(nomeDaTagDePessoa(u))}</span>`).join('')}</div>`
                : ''}</td>
            <td class="rel-data">${relData(card.startDate || (card.createdAt ? new Date(card.createdAt).toISOString().slice(0, 10) : null))}</td>
            <td class="rel-data">${relData(card.dueDate)}${sit ? ` <span class="rel-sit ${sit.classe}">${sit.texto}</span>` : ''}</td>
            <td class="rel-avanco">
                <span class="rel-barra"><span style="width:${pct}%"></span></span>
                <span class="rel-pct">${pct}%</span>
                <button type="button" class="rel-tirar rel-so-tela" data-tirar="${relEscapa(card.id)}"
                        title="Tirar esta atividade do relatório">&times;</button>
            </td>
        </tr>
    `;
}

    // ---------- Filtros do relatório ----------
// Ficam só na tela: o documento gerado sai com o que estiver filtrado, que é
// justamente a graça — dá pra emitir "só o que está atrasado" ou "só as
// tarefas do Alexandre" sem mexer em nada do quadro.
let relFiltro = { busca: '', pessoa: '', tag: '', status: '', prazo: '' };

function lerFiltrosDoRelatorio() {
    const v = id => (document.getElementById(id) || {}).value || '';
    relFiltro = {
        busca: v('relBusca').trim().toLowerCase(),
        pessoa: v('relFiltroPessoa'),
        tag: v('relFiltroTag'),
        status: v('relFiltroStatus'),
        prazo: v('relFiltroPrazo')
    };
}

// A atividade passa pelos filtros escolhidos?
function passaNosFiltrosDoRelatorio(card, hoje) {
    if (relFiltro.pessoa && card.personId !== relFiltro.pessoa) return false;
    if (relFiltro.tag && !(card.assignees || []).includes(relFiltro.tag)) return false;
    if (relFiltro.status && (card.status || 'todo') !== relFiltro.status) return false;

    if (relFiltro.prazo === 'semprazo' && card.dueDate) return false;
    if (relFiltro.prazo === 'comprazo' && !card.dueDate) return false;
    if (relFiltro.prazo === 'hoje' && card.dueDate !== hoje) return false;
    if (relFiltro.prazo === 'atrasada') {
        const atrasada = card.dueDate && card.dueDate < hoje && getProgress(card).percent < 100;
        if (!atrasada) return false;
    }

    if (relFiltro.busca) {
        const alvo = `${card.title || ''} ${nomeDoResponsavel(card.personId)} ${tagsDoRelatorio(card).map(nomeDaTagDePessoa).join(' ')}`.toLowerCase();
        if (!alvo.includes(relFiltro.busca)) return false;
    }
    return true;
}

// ---------- Atividades tiradas do relatório ----------
// Mesma ideia das pessoas escondidas: é escolha de quem está montando o
// relatório, não mudança no quadro. A tarefa continua lá pra todo mundo; ela
// só não entra NESTE documento. Por isso mora no navegador de quem tirou, por
// departamento.
let relatorioAtividadesFora = new Set();

function chaveDasAtividadesFora() {
    return `mse_rel_fora_${CURRENT_DEPARTMENT}_${(currentUserName || '').trim().toLowerCase()}`;
}

function carregarAtividadesForaDoRelatorio() {
    relatorioAtividadesFora = new Set();
    try {
        const salvo = JSON.parse(localStorage.getItem(chaveDasAtividadesFora()));
        if (Array.isArray(salvo)) relatorioAtividadesFora = new Set(salvo);
    } catch (e) { /* nada salvo ainda — começa vazio */ }
}

function salvarAtividadesForaDoRelatorio() {
    try {
        localStorage.setItem(chaveDasAtividadesFora(), JSON.stringify([...relatorioAtividadesFora]));
    } catch (e) {
        showToast('Não consegui guardar essa escolha no navegador.', 'error');
    }
}

function tirarAtividadeDoRelatorio(cardId) {
    relatorioAtividadesFora.add(cardId);
    salvarAtividadesForaDoRelatorio();
    renderPaginaDoRelatorio();
}

function devolverAtividadeAoRelatorio(cardId) {
    relatorioAtividadesFora.delete(cardId);
    salvarAtividadesForaDoRelatorio();
    renderPaginaDoRelatorio();
}

function limparAtividadesForaDoRelatorio() {
    relatorioAtividadesFora.clear();
    salvarAtividadesForaDoRelatorio();
    renderPaginaDoRelatorio();
}

function montarCorpoDoRelatorio() {
    const hoje = relatorioHojeISO();
    const deptLabel = DEPARTMENT_LABELS[CURRENT_DEPARTMENT] || DEPARTMENT_LABELS.programacao;
    const cards = getAtividadesDoRelatorio();

    // ---- Números do topo ----
    const porStatus = {};
    RELATORIO_STATUS.forEach(s => {
        porStatus[s.key] = cards.filter(c => (c.status || 'todo') === s.key);
    });
    const atrasadas = cards.filter(c => c.dueDate && c.dueDate < hoje && getProgress(c).percent < 100);
    const venceHoje = cards.filter(c => c.dueDate === hoje);
    const aguardandoBaixa = cards.filter(c => c.dueDate && c.dueDate < hoje && getProgress(c).percent >= 100);

    const kpis = [
        { rotulo: 'Total', valor: cards.length, classe: '' },
        ...RELATORIO_STATUS.map(s => ({ rotulo: s.label, valor: porStatus[s.key].length, classe: 'kpi-' + s.key })),
        { rotulo: 'Atrasadas', valor: atrasadas.length, classe: 'kpi-atrasada' }
    ];

    const avisos = [];
    if (venceHoje.length) avisos.push(`${venceHoje.length} atividade(s) vencem hoje`);
    if (aguardandoBaixa.length) avisos.push(`${aguardandoBaixa.length} com 100% e prazo vencido (aguardando baixa)`);
    if (atrasadas.length) avisos.push(`${atrasadas.length} atrasada(s)`);

    // ---- 1. Visão geral, agrupada por status ----
    const visaoGeral = RELATORIO_STATUS.map(s => {
        const doStatus = [...porStatus[s.key]].sort(ordenarPorVencimento);
        if (doStatus.length === 0) return '';
        return `
            <tr class="rel-grupo"><td colspan="5">
                <span class="rel-grupo-nome st-${s.key}">${s.label}</span>
                <span class="rel-grupo-qtd">${doStatus.length} atividade(s)</span>
            </td></tr>
            ${doStatus.map(c => relLinha(c, hoje, true)).join('')}
        `;
    }).join('');

    // ---- 2. Detalhamento por responsável ----
    const porPessoa = {};
    cards.forEach(c => { (porPessoa[c.personId] = porPessoa[c.personId] || []).push(c); });

    const blocosPessoa = Object.keys(porPessoa)
        .map(id => ({ id, nome: nomeDoResponsavel(id), cards: porPessoa[id] }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
        .map(p => {
            const resumo = RELATORIO_STATUS
                .map(s => {
                    const n = p.cards.filter(c => (c.status || 'todo') === s.key).length;
                    return n > 0 ? `${n} ${s.label.toLowerCase()}` : null;
                })
                .filter(Boolean).join(' · ');

            const linhas = RELATORIO_STATUS.map(s => {
                const doStatus = p.cards.filter(c => (c.status || 'todo') === s.key).sort(ordenarPorVencimento);
                if (doStatus.length === 0) return '';
                return `
                    <tr class="rel-subgrupo"><td colspan="4"><span class="rel-grupo-nome st-${s.key}">${s.label}</span></td></tr>
                    ${doStatus.map(c => relLinha(c, hoje, false)).join('')}
                `;
            }).join('');

            return `
                <section class="rel-pessoa">
                    <h3>${relEscapa(p.nome)} <small>${p.cards.length} tarefa(s) — ${resumo}</small>
                        ${podeEsconderPessoasDaPendencia()
                            ? `<button type="button" class="rel-tirar-pessoa rel-so-tela" data-tirar-pessoa="${relEscapa(p.id)}"
                                       title="Tirar ${relEscapa(p.nome)} do relatório">× tirar pessoa</button>`
                            : ''}
                    </h3>
                    <table class="rel-tabela">
                        <thead><tr><th>Atividade</th><th>Início</th><th>Prazo</th><th>Avanço</th></tr></thead>
                        <tbody>${linhas}</tbody>
                    </table>
                </section>
            `;
        }).join('');

// Devolve só o MIOLO do relatório. O estilo e a moldura (cabeçalho de
    // navegação, botão de imprimir) vivem em relatorio.html, que é uma página
    // de verdade como as outras — antes isto era um documento inteiro escrito
    // numa janela em branco criada na hora.
    return `

  <div class="rel-topo">
    <div>
      <h1><b>MSE</b> · ${relEscapa(deptLabel)} — Backlog e Entregas</h1>
      <p>${relEscapa(deptLabel)} · Status das atividades por responsável</p>
    </div>
    <div class="rel-posicao">Posição em<strong>${relData(hoje)}</strong></div>
  </div>

  <div class="rel-kpis">
    ${kpis.map(k => `<div class="rel-kpi ${k.classe}"><span>${k.rotulo}</span><b>${k.valor}</b></div>`).join('')}
  </div>
  ${avisos.length ? `<p class="rel-avisos">${avisos.join(' · ')}.</p>` : '<p class="rel-avisos"></p>'}

  <h2>1. Visão geral — todas as atividades</h2>
  <table class="rel-tabela">
    <thead><tr><th>Responsável</th><th>Atividade</th><th>Início</th><th>Prazo</th><th>Avanço</th></tr></thead>
    <tbody>${visaoGeral || '<tr><td colspan="5">Nenhuma atividade em aberto.</td></tr>'}</tbody>
  </table>

  <h2>2. Detalhamento por responsável</h2>
  ${blocosPessoa || '<p>Nenhuma atividade em aberto.</p>'}

  <p class="rel-fonte">Fonte: Portal MSE › ${relEscapa(deptLabel)} › Backlog e Entregas › Dashboard de Entregas · extraído em ${relData(hoje)}</p>
</body></html>`;
}

// Desenha o relatório dentro da própria página (relatorio.html).
function renderPaginaDoRelatorio() {
    const alvo = document.getElementById('relatorioConteudo');
    if (!alvo) return;
    alvo.innerHTML = montarCorpoDoRelatorio();

    const deptLabel = DEPARTMENT_LABELS[CURRENT_DEPARTMENT] || DEPARTMENT_LABELS.programacao;
    document.title = `Relatório de Backlog (${deptLabel}) — MSE Board`;

    alvo.querySelectorAll('[data-tirar]').forEach(btn => {
        btn.addEventListener('click', () => tirarAtividadeDoRelatorio(btn.dataset.tirar));
    });

    alvo.querySelectorAll('[data-ver-card]').forEach(el => {
        el.addEventListener('click', () => abrirResumoDoCard(el.dataset.verCard));
    });

    // Tirar a pessoa usa a MESMA lista das outras telas (pessoas escondidas):
    // quem sai daqui sai também do Dashboard, Estatísticas e Pendências.
    alvo.querySelectorAll('[data-tirar-pessoa]').forEach(btn => {
        btn.addEventListener('click', () => esconderPessoaDeTodasAsTelas(btn.dataset.tirarPessoa));
    });

    renderFaixaDePessoasForaDoRelatorio();

    renderFaixaDeAtividadesFora();
    renderSeletorDePessoasDoRelatorio();
    renderSeletorDeTagsDoRelatorio();
}

// Lista de responsáveis do seletor. Monta a partir de TODAS as atividades em
// aberto, não das filtradas — senão escolher alguém esvaziaria a própria
// lista e não haveria como trocar de pessoa depois.
function renderSeletorDePessoasDoRelatorio() {
    const sel = document.getElementById('relFiltroPessoa');
    if (!sel) return;

    const guardado = relFiltro.pessoa;
    const ids = [...new Set((state.cards || [])
        .filter(c => !c.archived && (c.status || 'todo') !== 'done' && !pessoaEstaOculta(c.personId))
        .map(c => c.personId))];

    const pessoas = ids
        .map(id => ({ id, nome: nomeDoResponsavel(id) }))
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

    sel.innerHTML = '<option value="">Todos</option>' +
        pessoas.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === guardado ? 'selected' : ''}>${escapeHtml(p.nome)}</option>`).join('');
}

// Tags de pessoas que aparecem na atividade do relatório (só em Programação)
function tagsDoRelatorio(card) {
    if (!quadroTemTagsDePessoas()) return [];
    return (card.assignees || []).filter(ehPessoaDeTag);
}

// Filtro de tags: as pessoas de tag que já entraram no board, mais quem
// estiver setado em alguma atividade. Fora de Programação o filtro some.
function renderSeletorDeTagsDoRelatorio() {
    const sel = document.getElementById('relFiltroTag');
    if (!sel) return;
    const campo = sel.closest('.rel-filtro-campo');
    if (!quadroTemTagsDePessoas()) {
        if (campo) campo.style.display = 'none';
        return;
    }
    const usados = [];
    (state.cards || []).forEach(c => (c.assignees || []).forEach(u => { if (!usados.includes(u)) usados.push(u); }));
    sel.innerHTML = '<option value="">Todos</option>' +
        pessoasParaTag(usados).map(u => `<option value="${escapeHtml(u)}" ${u === relFiltro.tag ? 'selected' : ''}>${escapeHtml(nomeDaTagDePessoa(u))}</option>`).join('');
}

function ligarFiltrosDoRelatorio() {
    const aplicar = () => { lerFiltrosDoRelatorio(); renderPaginaDoRelatorio(); };

    ['relBusca', 'relFiltroPessoa', 'relFiltroTag', 'relFiltroStatus', 'relFiltroPrazo'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', aplicar);
    });

    const limpar = document.getElementById('relLimparFiltros');
    if (limpar) {
        limpar.addEventListener('click', () => {
            ['relBusca', 'relFiltroPessoa', 'relFiltroTag', 'relFiltroStatus', 'relFiltroPrazo'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            aplicar();
        });
    }
}

// Faixa com as pessoas tiradas, pra poder trazer de volta.
function renderFaixaDePessoasForaDoRelatorio() {
    const box = document.getElementById('relPessoasForaBar');
    if (!box) return;
    if (!podeEsconderPessoasDaPendencia() || pendenciasPessoasOcultas.size === 0) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }
    box.style.display = 'flex';
    box.innerHTML = `
        <span class="rel-fora-label">${pendenciasPessoasOcultas.size} pessoa(s) fora do relatório:</span>
        ${[...pendenciasPessoasOcultas].map(id => `
            <button type="button" class="rel-fora-chip" data-devolver-pessoa="${escapeHtml(id)}" title="Trazer de volta">
                <i class="fa-solid fa-user-plus"></i>${escapeHtml(nomeDoResponsavel(id))}
            </button>
        `).join('')}
    `;
    box.querySelectorAll('[data-devolver-pessoa]').forEach(btn => {
        btn.addEventListener('click', () => mostrarPessoaDeTodasAsTelas(btn.dataset.devolverPessoa));
    });
}

// Faixa com o que foi tirado, pra poder devolver. Sem ela, tirar é um caminho
// sem volta: a linha some e não há de onde recuperá-la.
function renderFaixaDeAtividadesFora() {
    const box = document.getElementById('relForaBar');
    if (!box) return;

    if (relatorioAtividadesFora.size === 0) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }

    const nomeDaAtividade = id => {
        const c = (state.cards || []).find(x => x.id === id);
        return c ? c.title : '(tarefa removida do quadro)';
    };

    box.style.display = 'flex';
    box.innerHTML = `
        <span class="rel-fora-label">${relatorioAtividadesFora.size} atividade(s) fora deste relatório:</span>
        ${[...relatorioAtividadesFora].map(id => `
            <button type="button" class="rel-fora-chip" data-devolver="${escapeHtml(id)}" title="Colocar de volta">
                <i class="fa-solid fa-rotate-left"></i>${escapeHtml(nomeDaAtividade(id))}
            </button>
        `).join('')}
        <button type="button" class="rel-fora-todas" id="relDevolverTodasBtn">Devolver todas</button>
    `;

    box.querySelectorAll('[data-devolver]').forEach(btn => {
        btn.addEventListener('click', () => devolverAtividadeAoRelatorio(btn.dataset.devolver));
    });
    const todas = document.getElementById('relDevolverTodasBtn');
    if (todas) todas.addEventListener('click', limparAtividadesForaDoRelatorio);
}

// Gera o arquivo PDF e baixa, sem passar pela janela de impressão.
async function baixarRelatorioEmPdf() {
    const doc = document.getElementById('relatorioConteudo');
    const btn = document.getElementById('relBaixarBtn');
    if (!doc || typeof html2pdf === 'undefined') {
        // Biblioteca não carregou (CDN fora do ar, rede bloqueada): em vez de
        // não fazer nada, cai na impressão, de onde dá pra salvar em PDF.
        showToast('Não consegui montar o arquivo; abrindo a impressão pra salvar em PDF.');
        window.print();
        return;
    }

    const rotulo = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Gerando...'; }

    const deptLabel = DEPARTMENT_LABELS[CURRENT_DEPARTMENT] || DEPARTMENT_LABELS.programacao;
    const hoje = relatorioHojeISO();

    try {
        await html2pdf().set({
            margin: [8, 8, 10, 8],
            filename: `Backlog_${deptLabel.replace(/\s+/g, '_')}_${hoje}.pdf`,
            image: { type: 'jpeg', quality: 0.96 },
            // escala 2 pra o texto não sair serrilhado no arquivo
            html2canvas: {
                scale: 2, useCORS: true, backgroundColor: '#ffffff',
                // O html2pdf fotografa a página, não usa o CSS de impressão:
                // os botões de tirar sairiam no arquivo se não fossem pulados.
                ignoreElements: el => el.classList && el.classList.contains('rel-so-tela')
            },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            // Não corta um responsável nem uma linha no meio da quebra
            pagebreak: { mode: ['css', 'legacy'], avoid: ['tr', '.rel-pessoa'] }
        }).from(doc).save();
    } catch (e) {
        console.error('Falha ao gerar o PDF:', e);
        showToast('Não consegui gerar o arquivo. Tente de novo ou use Ctrl+P pra salvar em PDF.', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = rotulo; }
    }
}

// ==========================================
// PÁGINA SOLTA: PENDÊNCIAS POR PESSOA
// ==========================================
// Mesma ideia do painel de pendências do Portal, só que o agrupamento é por
// PESSOA (a coluna do quadro) em vez de por departamento, e "Concluída" não
// entra — nem como coluna, nem nos números do topo. Esta tela é só do que
// ainda está em aberto.
//
// Não guarda dados próprios: lê os mesmos post-its do quadro (state.cards) e
// grava pelos mesmos caminhos (moveCard, persistCard). Mudar o status aqui
// muda no quadro, e vice-versa.

// As quatro raias em aberto do quadro. "done" fica de fora de propósito.
const PENDENCIAS_LANES = [
    // corTexto só existe onde a cor vira texto e o tom de fundo não serve;
    // sem ela, vale a mesma cor das barras.
    { key: 'afazer',  label: 'A Fazer',  cor: 'var(--orange)', corTexto: 'var(--orange-texto)' },
    { key: 'todo',    label: 'Fazendo',  cor: 'var(--accent)' },
    { key: 'testing', label: 'Em Teste', cor: '#7c3aed' },
    { key: 'paused',  label: 'Pausado',  cor: 'var(--yellow)', corTexto: 'var(--yellow-texto)' }
];

// Filtro de pessoa da tela (vazio = todas). Fica só na memória: é navegação,
// não configuração do quadro.
let pendenciasPersonFilter = '';

// ---------- Esconder pessoas da tela ----------
// Tirar gente da lista é uma preferência de quem está OLHANDO, não uma mudança
// no quadro: os post-its continuam lá, a pessoa continua com as tarefas dela e
// ninguém mais vê diferença. Por isso fica no navegador de quem escondeu, e
// não no estado compartilhado — assim não há risco de alguém sumir do quadro
// dos outros sem querer. O preço é que a lista não acompanha em outro
// computador; se precisar disso, tem que ir pro servidor.
// Além do papel de Admin, esta conta também pode esconder pessoas.
const OLHO_LIBERADO_TAMBEM_PARA = ['matheus.batista@mse.com.br'];

let pendenciasPessoasOcultas = new Set();

function podeEsconderPessoasDaPendencia() {
    const email = (currentUserName || '').trim().toLowerCase();
    if (OLHO_LIBERADO_TAMBEM_PARA.includes(email)) return true;
    return getMemberRole(currentUserName) === 'Admin';
}

// A lista é por pessoa E por departamento: esconder alguém em Planejamento
// não pode sumir com ela em Programação, onde pode ser outra equipe.
function chaveDasPessoasOcultas() {
    return `mse_pend_ocultos_${CURRENT_DEPARTMENT}_${(currentUserName || '').trim().toLowerCase()}`;
}

function carregarPessoasOcultasDaPendencia() {
    pendenciasPessoasOcultas = new Set();
    if (!podeEsconderPessoasDaPendencia()) return;
    try {
        // Lê também a chave antiga (sem departamento) pra quem já tinha
        // escondido alguém antes desta mudança não perder a lista.
        const antiga = JSON.parse(localStorage.getItem(`mse_pend_ocultos_${(currentUserName || '').trim().toLowerCase()}`));
        const salvo = JSON.parse(localStorage.getItem(chaveDasPessoasOcultas())) || antiga;
        if (Array.isArray(salvo)) pendenciasPessoasOcultas = new Set(salvo);
    } catch (e) { /* nada salvo ainda, ou salvo corrompido — começa vazio */ }
}

// Vale pra qualquer uma das telas soltas: a lista de escondidos é uma só.
function pessoaEstaOculta(personId) {
    return pendenciasPessoasOcultas.has(personId);
}

function salvarPessoasOcultasDaPendencia() {
    try {
        localStorage.setItem(chaveDasPessoasOcultas(), JSON.stringify([...pendenciasPessoasOcultas]));
    } catch (e) {
        showToast('Não consegui guardar essa preferência no navegador.', 'error');
    }
}

function esconderPessoaDaPendencia(personId) {
    pendenciasPessoasOcultas.add(personId);
    // Se a pessoa escondida era justamente a do filtro, a tela ficaria vazia
    // sem explicação — volta pra "Todas as pessoas".
    if (pendenciasPersonFilter === personId) pendenciasPersonFilter = '';
    salvarPessoasOcultasDaPendencia();
    renderPendencias();
    showToast(`${nomeDaPessoaDaPendencia(personId)} saiu da sua lista. As tarefas dela continuam no quadro.`, 'success');
}

function mostrarPessoaDaPendencia(personId) {
    pendenciasPessoasOcultas.delete(personId);
    salvarPessoasOcultasDaPendencia();
    renderPendencias();
}

// Quem pode mexer: Admin e Editor. Observador (e quem não está em Membros)
// só visualiza, igual ao resto do quadro.
function podeEditarPendencias() {
    const papel = getMemberRole(currentUserName);
    return papel === 'Admin' || papel === 'Editor';
}

// Post-its que contam como pendência: em aberto, não arquivados e de uma
// coluna de pessoa de verdade.
// Chave "Aparece nos dashboards" de cada tarefa. Desligada, a tarefa some de
// TODAS as telas de acompanhamento (Pendências, Dashboard, Estatísticas e
// Relatório) e deixa de contar nos números delas — tirar 20 atividades tem
// que baixar 20 do "Pendente". No quadro ela continua normal.
// Usa o campo hiddenFromDashboard, que já é gravado no banco: vale pra todo
// mundo, não só pra quem desligou.
function entraNosDashboards(card) {
    if (card.hiddenFromDashboard) return false;
    // Chave da COLUNA: pessoa desligada tira todas as tarefas dela de uma vez.
    return !(state.dashboardForaPessoas || []).includes(card.personId);
}

function pessoaApareceNosDashboards(personId) {
    return !(state.dashboardForaPessoas || []).includes(personId);
}

// Liga/desliga uma coluna inteira. Fica no board_state (não numa coluna nova
// da tabela people), então não precisa de migração de banco e vale pra todo
// mundo que abrir os dashboards.
function alternarPessoaNosDashboards(personId, aparece) {
    if (isObserver) return;
    const lista = new Set(state.dashboardForaPessoas || []);
    if (aparece) lista.delete(personId); else lista.add(personId);
    state.dashboardForaPessoas = [...lista];

    const pessoa = (state.people || []).find(p => p.id === personId);
    const nome = pessoa ? pessoa.name : 'Coluna';
    const qtd = (state.cards || []).filter(c => c.personId === personId && !c.archived && (c.status || 'todo') !== 'done').length;
    logAudit(`${aparece ? 'Colocou' : 'Tirou'} a coluna "${nome}" ${aparece ? 'nos' : 'dos'} dashboards`);
    saveState();
    showToast(aparece
        ? `${escapeHtml(nome)} volta a aparecer nos dashboards.`
        : `${escapeHtml(nome)} saiu dos dashboards e dos contadores (${qtd} em aberto).`, 'success');
    renderBoard();
}

// ==========================================
// RESPONSÁVEIS POR COLUNA (avisos dos cards da MIA)
// Quem é marcado no sino da coluna recebe, quando chega card com a etiqueta
// MIA nela, o aviso no Google Chat (mandado pela MIA, no e-mail da pessoa) e
// um pop-up aqui no quadro. Fica no board_state:
// state.responsaveisColunas[<id da coluna>] = [e-mails].
// ==========================================
function responsaveisDaColuna(personId) {
    const mapa = state.responsaveisColunas || {};
    return Array.isArray(mapa[personId]) ? mapa[personId].map(e => String(e).toLowerCase()) : [];
}

function ehCardDaMia(card) {
    return (card.labelIds || []).some(id => {
        if (id === 'label_mia' || String(id).indexOf('label_mia_') === 0) return true;
        const etiqueta = (state.labels || []).find(l => l.id === id);
        return !!(etiqueta && String(etiqueta.name || '').trim().toLowerCase() === 'mia');
    });
}

function linhaDeResponsavel(email, marcado, podeEditar) {
    return `
        <label class="member-row resp-coluna-linha">
            <span class="member-row-name user-list-identity">
                <span class="resp-coluna-avatar"><img src="${getAvatarUrl(email, 40)}" alt="" class="user-list-avatar-img"></span>
                <span class="user-list-text">
                    <span class="user-list-name">${escapeHtml(deriveNameFromEmail(email))}</span>
                    <span class="user-list-email">${escapeHtml(email)}</span>
                </span>
            </span>
            <input type="checkbox" class="resp-coluna-check" value="${escapeHtml(email)}" ${marcado ? 'checked' : ''} ${podeEditar ? '' : 'disabled'}>
        </label>`;
}

function abrirResponsaveisDaColuna(personId) {
    const pessoa = (state.people || []).find(p => p.id === personId);
    if (!pessoa) return;
    const podeEditar = !isObserver;

    let modal = document.getElementById('respColunaModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'respColunaModal';
        modal.className = 'modal';
        document.body.appendChild(modal);
        modal.addEventListener('click', e => { if (e.target === modal) modal.style.display = 'none'; });
    }

    const escolhidos = new Set(responsaveisDaColuna(personId));
    const emails = new Set();
    const juntar = u => { if (u && String(u).includes('@') && u !== BOOTSTRAP_ADMIN_EMAIL) emails.add(String(u).toLowerCase()); };
    (state.knownUsers || []).forEach(juntar);
    Object.keys(state.members || {}).forEach(juntar);
    escolhidos.forEach(e => emails.add(e));
    const lista = [...emails].sort((a, b) => deriveNameFromEmail(a).localeCompare(deriveNameFromEmail(b), 'pt-BR'));

    modal.innerHTML = `
        <div class="modal-content resp-coluna-modal">
            <span class="close-btn" data-fechar>&times;</span>
            <h3><i class="fa-solid fa-bell"></i> Responsáveis · ${escapeHtml(pessoa.name)}</h3>
            <p class="settings-subtitle">Quando chegar um card com a etiqueta <b>MIA</b> nesta coluna, quem estiver marcado recebe o aviso no Google Chat (no e-mail da pessoa) e um pop-up aqui no quadro.</p>
            <div class="members-list resp-coluna-lista">
                ${lista.map(e => linhaDeResponsavel(e, escolhidos.has(e), podeEditar)).join('')
                    || '<p class="resp-coluna-vazio">Ninguém entrou neste quadro ainda. Adicione o e-mail abaixo.</p>'}
            </div>
            ${podeEditar ? `
            <form class="member-add-row resp-coluna-add">
                <input type="email" placeholder="outro e-mail (nome@mse.com.br)">
                <button type="submit" class="btn-secondary">Adicionar</button>
            </form>
            <div class="resp-coluna-acoes">
                <button type="button" class="btn-secondary" data-fechar>Cancelar</button>
                <button type="button" class="btn-primary" data-salvar>Salvar</button>
            </div>` : '<p class="resp-coluna-vazio">Só quem não é Observador pode alterar.</p>'}
        </div>`;

    modal.querySelectorAll('[data-fechar]').forEach(b => b.addEventListener('click', () => { modal.style.display = 'none'; }));

    const form = modal.querySelector('.resp-coluna-add');
    if (form) {
        form.addEventListener('submit', e => {
            e.preventDefault();
            const campo = form.querySelector('input');
            const email = campo.value.trim().toLowerCase();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('Digite um e-mail válido.', 'error'); return; }
            const listaEl = modal.querySelector('.resp-coluna-lista');
            const existente = [...listaEl.querySelectorAll('.resp-coluna-check')].find(c => c.value === email);
            if (existente) {
                existente.checked = true;
            } else {
                const vazio = listaEl.querySelector('.resp-coluna-vazio');
                if (vazio) vazio.remove();
                listaEl.insertAdjacentHTML('afterbegin', linhaDeResponsavel(email, true, true));
            }
            campo.value = '';
        });
    }

    const salvar = modal.querySelector('[data-salvar]');
    if (salvar) {
        salvar.addEventListener('click', () => {
            const marcados = [...modal.querySelectorAll('.resp-coluna-check:checked')].map(c => c.value);
            const mapa = Object.assign({}, state.responsaveisColunas || {});
            if (marcados.length) mapa[personId] = marcados; else delete mapa[personId];
            state.responsaveisColunas = mapa;
            logAudit(`Responsáveis da coluna "${pessoa.name}" (avisos da MIA): ${marcados.length ? marcados.join(', ') : 'nenhum'}`);
            saveState();
            modal.style.display = 'none';
            showToast(marcados.length
                ? `${marcados.length} responsável(is) na coluna ${escapeHtml(pessoa.name)}.`
                : `A coluna ${escapeHtml(pessoa.name)} ficou sem responsáveis.`, 'success');
            renderBoard();
        });
    }

    modal.style.display = 'flex';
}

// Cards da MIA que acabaram de chegar (criados ou movidos) numa coluna em que
// quem está com o quadro aberto é responsável.
function cardsDaMiaQueChegaram(antigos, novos) {
    const eu = String(currentUserName || '').toLowerCase();
    if (!eu || !state.responsaveisColunas) return [];
    const colunaAntes = new Map((antigos || []).map(c => [c.id, c.personId]));
    return (novos || []).filter(c => !c.archived
        && colunaAntes.get(c.id) !== c.personId
        && ehCardDaMia(c)
        && responsaveisDaColuna(c.personId).includes(eu));
}

// Quem não estava com o quadro aberto quando o card chegou também vê o pop-up:
// ao abrir o quadro, aparecem os cards da MIA dos últimos 7 dias, em A Fazer,
// nas colunas em que a pessoa é responsável e que ela ainda não viu (neste navegador).
const CARDS_DA_MIA_JANELA_MS = 7 * 24 * 60 * 60 * 1000;
function chaveCardsDaMiaVistos() {
    return 'mse_mia_vistos_' + String(currentUserName || '').toLowerCase();
}
function cardsDaMiaVistos() {
    try {
        const lista = JSON.parse(localStorage.getItem(chaveCardsDaMiaVistos()) || '[]');
        return new Set(Array.isArray(lista) ? lista : []);
    } catch (e) {
        return new Set();
    }
}
function marcarCardsDaMiaVistos(ids) {
    try {
        const vistos = [...cardsDaMiaVistos()];
        ids.forEach(id => { if (!vistos.includes(id)) vistos.push(id); });
        localStorage.setItem(chaveCardsDaMiaVistos(), JSON.stringify(vistos.slice(-500)));
    } catch (e) { /* sem armazenamento: o pop-up só aparece ao vivo */ }
}
function cardsDaMiaPendentes() {
    const eu = String(currentUserName || '').toLowerCase();
    if (!eu || !state.responsaveisColunas) return [];
    const vistos = cardsDaMiaVistos();
    const desde = Date.now() - CARDS_DA_MIA_JANELA_MS;
    return (state.cards || []).filter(c => !c.archived
        && (c.status || 'todo') === 'todo'
        && (Number(c.createdAt) || 0) >= desde
        && !vistos.has(c.id)
        && ehCardDaMia(c)
        && responsaveisDaColuna(c.personId).includes(eu));
}
function mostrarCardsDaMiaPendentes() {
    const pendentes = cardsDaMiaPendentes();
    if (pendentes.length > 0) mostrarPopupDeCardDaMia(pendentes);
}

let cardsDaMiaNoPopup = [];
function mostrarPopupDeCardDaMia(cards) {
    cardsDaMiaNoPopup = cardsDaMiaNoPopup.concat(cards.filter(c => !cardsDaMiaNoPopup.some(x => x.id === c.id)));
    let modal = document.getElementById('miaChegouModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'miaChegouModal';
        modal.className = 'modal';
        document.body.appendChild(modal);
    }
    const fechar = () => { marcarCardsDaMiaVistos(cardsDaMiaNoPopup.map(c => c.id)); modal.style.display = 'none'; cardsDaMiaNoPopup = []; };
    const qtd = cardsDaMiaNoPopup.length;
    modal.innerHTML = `
        <div class="modal-content mia-chegou-modal">
            <span class="close-btn" data-fechar>&times;</span>
            <h3><i class="fa-solid fa-robot"></i> ${qtd > 1 ? qtd + ' cards novos da MIA' : 'Card novo da MIA'}</h3>
            <p class="settings-subtitle">Chegou em coluna em que você é responsável.</p>
            <div class="mia-chegou-lista">
                ${cardsDaMiaNoPopup.map(c => {
                    const coluna = (state.people || []).find(p => p.id === c.personId);
                    return `
                    <div class="mia-chegou-item">
                        <div class="mia-chegou-texto">
                            <strong>${escapeHtml(c.title || '(sem título)')}</strong>
                            <span>${escapeHtml(coluna ? coluna.name : '')}</span>
                        </div>
                        <button type="button" class="btn-primary" data-abrir="${escapeHtml(c.id)}">Abrir</button>
                    </div>`;
                }).join('')}
            </div>
            <div class="resp-coluna-acoes"><button type="button" class="btn-secondary" data-fechar>Ok</button></div>
        </div>`;
    modal.querySelectorAll('[data-fechar]').forEach(b => b.addEventListener('click', fechar));
    modal.querySelectorAll('[data-abrir]').forEach(b => b.addEventListener('click', () => {
        const id = b.dataset.abrir;
        fechar();
        openViewModal(id);
    }));
    modal.style.display = 'flex';
}

function getPendencias() {
    return (state.cards || []).filter(card => {
        if (card.archived) return false;
        if (!entraNosDashboards(card)) return false;
        // Concluída some dos dois jeitos possíveis: pela raia e pela aba
        if ((card.status || 'todo') === 'done') return false;
        const pessoa = (state.people || []).find(p => p.id === card.personId);
        if (pessoa && pessoa.isDone) return false;
        // "Sugestões Mia" é uma caixa de entrada, não a pendência de alguém
        if (card.personId === 'suggestions') return false;
        // Pessoas escondidas por quem está olhando somem daqui — e, com isso,
        // dos números, do gráfico, das colunas e do seletor de uma vez só.
        if (pendenciasPessoasOcultas.has(card.personId)) return false;
        return true;
    });
}

function nomeDaPessoaDaPendencia(personId) {
    const p = (state.people || []).find(pp => pp.id === personId);
    return p ? p.name : 'Sem coluna';
}

// Número curto e estável por post-it (#1, #2...), na ordem de criação — é o
// "#12" que aparece no topo de cada card.
let pendenciasNumeroPorCard = {};

function recalcularNumerosDasPendencias() {
    pendenciasNumeroPorCard = {};
    [...(state.cards || [])]
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
        .forEach((c, i) => { pendenciasNumeroPorCard[c.id] = i + 1; });
}

// ---------- Desenho da tela ----------

function renderPendencias() {
    recalcularNumerosDasPendencias();
    renderPendenciasPersonFilter();
    renderPendenciasStats();
    renderPendenciasChart();
    renderPendenciasBoard();
}

// Só as pendências que passam pelo filtro de pessoa
function getPendenciasFiltradas() {
    const todas = getPendencias();
    if (!pendenciasPersonFilter) return todas;
    return todas.filter(c => c.personId === pendenciasPersonFilter);
}

function renderPendenciasPersonFilter() {
    const select = document.getElementById('pendPersonFilter');
    if (!select) return;

    const comPendencia = [...new Set(getPendencias().map(c => c.personId))]
        .map(id => (state.people || []).find(p => p.id === id))
        .filter(Boolean)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    select.innerHTML = '<option value="">Todas as pessoas</option>' +
        comPendencia.map(p =>
            `<option value="${escapeHtml(p.id)}" ${p.id === pendenciasPersonFilter ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
        ).join('');

    const sub = document.getElementById('pendSubtitle');
    if (sub) {
        const qtdPessoas = comPendencia.length;
        sub.textContent = `${qtdPessoas} pessoa(s) com pendência · só o que está em aberto`
            + (podeEditarPendencias() ? ' · arraste os cards entre as colunas' : ' · somente leitura');
    }
}

function renderPendenciasStats() {
    const box = document.getElementById('pendStats');
    if (!box) return;

    const cards = getPendenciasFiltradas();
    const cartoes = [
        { rotulo: 'Total', valor: cards.length, cor: 'var(--navy-2)' },
        ...PENDENCIAS_LANES.map(l => ({
            rotulo: l.label,
            valor: cards.filter(c => (c.status || 'todo') === l.key).length,
            cor: l.cor,
            corTexto: l.corTexto || l.cor
        }))
    ];

    box.innerHTML = cartoes.map(c => `
        <div class="pend-stat" style="border-left-color:${c.cor};">
            <div class="pend-stat-label">${escapeHtml(c.rotulo)}</div>
            <div class="pend-stat-value" style="color:${c.corTexto || c.cor};">${c.valor}</div>
        </div>
    `).join('');
}

function renderPendenciasChart() {
    const legenda = document.getElementById('pendChartLegend');
    const box = document.getElementById('pendChart');
    if (!box) return;

    if (legenda) {
        legenda.innerHTML = PENDENCIAS_LANES.map(l =>
            `<span class="pend-legend-item"><i style="background:${l.cor}"></i>${l.label}</span>`
        ).join('');
    }

    // Agrupa por pessoa (respeitando o filtro) e ordena de quem tem mais
    // pendência pra quem tem menos — a pergunta que a tela responde.
    const porPessoa = {};
    getPendenciasFiltradas().forEach(card => {
        (porPessoa[card.personId] = porPessoa[card.personId] || []).push(card);
    });

    const linhas = Object.keys(porPessoa)
        .map(id => ({ id, nome: nomeDaPessoaDaPendencia(id), cards: porPessoa[id] }))
        .sort((a, b) => b.cards.length - a.cards.length || a.nome.localeCompare(b.nome, 'pt-BR'));

    const podeEsconder = podeEsconderPessoasDaPendencia();
    box.classList.toggle('tem-olho', podeEsconder);

    if (linhas.length === 0) {
        box.innerHTML = '<p class="pend-vazio">Nenhuma pendência em aberto.</p>'
            + montaListaDePessoasEscondidas();
        ligarBotoesDeEsconderPessoa();
        return;
    }

    box.innerHTML = linhas.map(linha => {
        const total = linha.cards.length;
        // Cada barra vai a 100% mostrando a MISTURA de status da pessoa; o
        // total aparece do lado pra não perder a noção de volume.
        const faixas = PENDENCIAS_LANES.map(l => {
            const n = linha.cards.filter(c => (c.status || 'todo') === l.key).length;
            if (n === 0) return '';
            const pct = (n / total) * 100;
            return `<span class="pend-bar-seg" style="width:${pct}%; background:${l.cor};" title="${l.label}: ${n}"></span>`;
        }).join('');

        const olho = podeEsconder
            ? `<button type="button" class="pend-olho" data-esconder="${escapeHtml(linha.id)}"
                       title="Tirar ${escapeHtml(linha.nome)} da sua lista" aria-label="Tirar ${escapeHtml(linha.nome)} da sua lista">
                   <i class="fa-solid fa-eye"></i>
               </button>`
            : '';

        return `
            <div class="pend-chart-row">
                <span class="pend-chart-name" title="${escapeHtml(linha.nome)}">${escapeHtml(linha.nome)}</span>
                <span class="pend-chart-total">${total}</span>
                <span class="pend-bar">${faixas}</span>
                ${olho}
            </div>
        `;
    }).join('') + montaListaDePessoasEscondidas();

    ligarBotoesDeEsconderPessoa();
}

// Quem foi escondido fica listado embaixo do gráfico. Sem isso, esconder é um
// caminho sem volta: a pessoa some e não há de onde trazê-la de volta.
function montaListaDePessoasEscondidas() {
    if (!podeEsconderPessoasDaPendencia() || pendenciasPessoasOcultas.size === 0) return '';

    const itens = [...pendenciasPessoasOcultas].map(id => `
        <button type="button" class="pend-oculto-chip" data-mostrar="${escapeHtml(id)}"
                title="Trazer de volta">
            <i class="fa-solid fa-eye-slash"></i>${escapeHtml(nomeDaPessoaDaPendencia(id))}
        </button>
    `).join('');

    return `
        <div class="pend-ocultos">
            <span class="pend-ocultos-label">Fora da sua lista (só sua) — clique pra trazer de volta:</span>
            ${itens}
        </div>
    `;
}

function ligarBotoesDeEsconderPessoa() {
    const box = document.getElementById('pendChart');
    if (!box) return;
    box.querySelectorAll('[data-esconder]').forEach(btn => {
        btn.addEventListener('click', () => esconderPessoaDaPendencia(btn.dataset.esconder));
    });
    box.querySelectorAll('[data-mostrar]').forEach(btn => {
        btn.addEventListener('click', () => mostrarPessoaDaPendencia(btn.dataset.mostrar));
    });
}

function renderPendenciasBoard() {
    const box = document.getElementById('pendBoard');
    if (!box) return;

    const cards = getPendenciasFiltradas();
    const podeEditar = podeEditarPendencias();

    box.innerHTML = PENDENCIAS_LANES.map(lane => {
        const daLane = cards
            .filter(c => (c.status || 'todo') === lane.key)
            .sort((a, b) => nomeDaPessoaDaPendencia(a.personId).localeCompare(nomeDaPessoaDaPendencia(b.personId), 'pt-BR')
                || (a.title || '').localeCompare(b.title || '', 'pt-BR'));

        return `
            <section class="pend-col" data-lane="${lane.key}" style="--pend-cor:${lane.cor};">
                <header class="pend-col-head">
                    <span class="pend-col-title"><i class="pend-dot"></i>${lane.label}</span>
                    <span class="pend-col-count">${daLane.length}</span>
                </header>
                <div class="pend-col-body" data-lane="${lane.key}">
                    ${daLane.map(c => montaCardDePendencia(c, podeEditar)).join('')
                      || '<p class="pend-vazio-col">Nada aqui.</p>'}
                </div>
                ${podeEditar ? `<button type="button" class="pend-novo-btn" data-novo="${lane.key}">+ Novo item</button>` : ''}
            </section>
        `;
    }).join('');

    ligarInteracoesDasPendencias();
}

function montaCardDePendencia(card, podeEditar) {
    const numero = pendenciasNumeroPorCard[card.id] || 0;
    const pessoa = nomeDaPessoaDaPendencia(card.personId);
    const resumo = (card.resumo || '').trim();
    const obs = (card.observacao || '').trim();

    const prazo = card.dueDate
        ? `<span class="pend-card-prazo${isOverdue(card) ? ' is-late' : ''}"><i class="fa-solid fa-calendar-days"></i> ${formatDateBR(card.dueDate)}</span>`
        : '';

    // O seletor inclui "Concluída": é assim que a pessoa encerra a tarefa —
    // ao escolher, o card sai desta tela (que é só do que está em aberto).
    const seletor = podeEditar ? `
        <select class="pend-card-status" data-status-de="${escapeHtml(card.id)}">
            ${PENDENCIAS_LANES.map(l => `<option value="${l.key}" ${l.key === (card.status || 'todo') ? 'selected' : ''}>${l.label}</option>`).join('')}
            <option value="done">Concluída ✓</option>
        </select>
    ` : `<span class="pend-card-status-ro">${PENDENCIAS_LANES.find(l => l.key === (card.status || 'todo'))?.label || 'Fazendo'}</span>`;

    return `
        <article class="pend-card" data-card="${escapeHtml(card.id)}" ${podeEditar ? 'draggable="true"' : ''}>
            <div class="pend-card-top">
                <span class="pend-card-meta">#${numero} · ${escapeHtml(pessoa)}</span>
                ${podeEditar ? `<button type="button" class="pend-card-del" data-excluir="${escapeHtml(card.id)}" title="Excluir tarefa">&times;</button>` : ''}
            </div>
            <h4 class="pend-card-title">${escapeHtml(card.title || '(sem título)')}</h4>
            <p class="pend-card-desc${resumo ? '' : ' is-empty'}">${resumo ? escapeHtml(resumo) : 'Sem resumo'}</p>
            <p class="pend-card-obs">
                <strong>Obs:</strong>
                <span class="pend-obs-text${obs ? '' : ' is-empty'}" ${podeEditar ? `data-obs-de="${escapeHtml(card.id)}" title="Clique para editar"` : ''}>${obs ? escapeHtml(obs) : 'adicionar observação...'}</span>
            </p>
            <div class="pend-card-foot">
                ${prazo}
                ${seletor}
            </div>
        </article>
    `;
}

// ---------- Interações ----------

function ligarInteracoesDasPendencias() {
    const box = document.getElementById('pendBoard');
    if (!box) return;

    // Trocar status pelo seletor
    box.querySelectorAll('select[data-status-de]').forEach(sel => {
        sel.addEventListener('change', () => {
            moverPendencia(sel.dataset.statusDe, sel.value);
        });
    });

    // Excluir
    box.querySelectorAll('button[data-excluir]').forEach(btn => {
        btn.addEventListener('click', () => {
            const card = (state.cards || []).find(c => c.id === btn.dataset.excluir);
            if (!card) return;
            showConfirm(`Excluir "${card.title}"? Essa ação remove a tarefa do quadro.`, () => {
                deleteCardById(card.id);
                renderPendencias();
                showToast('Tarefa excluída.', 'success');
            });
        });
    });

    // Observação editável no próprio card
    box.querySelectorAll('[data-obs-de]').forEach(el => {
        el.addEventListener('click', () => editarObservacaoDaPendencia(el));
    });

    // Arrastar entre colunas
    box.querySelectorAll('.pend-card[draggable="true"]').forEach(card => {
        card.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', card.dataset.card);
            card.classList.add('is-dragging');
            iniciarRolagemDeArrasto();
        });
        card.addEventListener('dragend', () => {
            card.classList.remove('is-dragging');
            pararRolagemDeArrasto();
        });
    });

    box.querySelectorAll('.pend-col-body').forEach(col => {
        col.addEventListener('dragover', (e) => {
            e.preventDefault();
            col.classList.add('is-drop-target');
        });
        col.addEventListener('dragleave', () => col.classList.remove('is-drop-target'));
        col.addEventListener('drop', (e) => {
            e.preventDefault();
            col.classList.remove('is-drop-target');
            const cardId = e.dataTransfer.getData('text/plain');
            if (cardId) moverPendencia(cardId, col.dataset.lane);
        });
    });

    // Novo item
    box.querySelectorAll('button[data-novo]').forEach(btn => {
        btn.addEventListener('click', () => abrirNovaPendencia(btn));
    });
}

function moverPendencia(cardId, novoStatus) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card || !podeEditarPendencias()) return;
    if ((card.status || 'todo') === novoStatus) return;

    // Entrar em "Fazendo" exige início e término; pede e refaz o movimento
    if (exigeDatasParaFazendo(card, novoStatus)) {
        pedirDatasParaFazendo(card, () => moverPendencia(cardId, novoStatus));
        return;
    }

    // Mantém a pessoa; aqui só o status muda
    moveCard(cardId, card.personId, novoStatus);
    persistCard(card); // grava também as datas, se acabaram de ser preenchidas

    if (novoStatus === 'done') {
        showToast(`"${card.title}" concluída — saiu das pendências.`, 'success');
    }
    renderPendencias();
}

function editarObservacaoDaPendencia(el) {
    const cardId = el.dataset.obsDe;
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card) return;

    el.contentEditable = 'true';
    el.classList.remove('is-empty');
    el.textContent = card.observacao || '';
    el.focus();
    document.execCommand('selectAll', false, null);

    const encerrar = (gravar) => {
        el.contentEditable = 'false';
        el.removeEventListener('blur', aoSair);
        el.removeEventListener('keydown', aoTeclar);
        if (gravar) {
            // saveDashboardObservation já compara com o valor atual e só
            // grava se mudou de verdade
            saveDashboardObservation(cardId, el.textContent.trim());
        }
        renderPendencias();
    };
    const aoSair = () => encerrar(true);
    const aoTeclar = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); el.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); encerrar(false); }
    };

    el.addEventListener('blur', aoSair);
    el.addEventListener('keydown', aoTeclar);
}

// Formulário curto no pé da coluna: título + pessoa. O resto (resumo,
// checklist, prazo) continua sendo editado no quadro.
function abrirNovaPendencia(btn) {
    const lane = btn.dataset.novo;
    const col = btn.closest('.pend-col');
    if (!col || col.querySelector('.pend-novo-form')) return;

    const pessoas = (state.people || []).filter(p => !p.isDone && p.id !== 'suggestions');
    if (pessoas.length === 0) {
        showToast('Crie uma coluna de pessoa no quadro antes de adicionar pendências.');
        return;
    }

    const form = document.createElement('div');
    form.className = 'pend-novo-form';
    form.innerHTML = `
        <input type="text" class="pend-novo-titulo" placeholder="Título da tarefa" maxlength="200">
        <select class="pend-novo-pessoa">
            ${pessoas.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === pendenciasPersonFilter ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
        </select>
        <div class="pend-novo-datas" style="display:flex;gap:6px;">
            <label style="flex:1;font-size:0.75rem;">Início<input type="date" class="pend-novo-inicio" value="${relatorioHojeISO()}" style="width:100%;"></label>
            <label style="flex:1;font-size:0.75rem;">Término<input type="date" class="pend-novo-fim" style="width:100%;"></label>
        </div>
        <div class="pend-novo-acoes">
            <button type="button" class="pend-novo-cancelar">Cancelar</button>
            <button type="button" class="pend-novo-criar">Criar</button>
        </div>
    `;
    btn.before(form);

    const input = form.querySelector('.pend-novo-titulo');
    input.focus();

    const criar = () => {
        const titulo = input.value.trim();
        if (!titulo) { showToast('Escreva um título.'); input.focus(); return; }
        const inicioNovo = form.querySelector('.pend-novo-inicio').value;
        const fimNovo = form.querySelector('.pend-novo-fim').value;
        if (!inicioNovo && !ehColunaRadar(form.querySelector('.pend-novo-pessoa').value)) { showToast('Preencha a data de início.', 'error'); return; }
        if (inicioNovo && fimNovo && fimNovo < inicioNovo) { showToast('O término não pode ser antes do início.', 'error'); return; }

        const novoId = addCard({
            personId: form.querySelector('.pend-novo-pessoa').value,
            title: titulo,
            lines: [],
            color: 'yellow',
            priority: 'media',
            startDate: inicioNovo,
            dueDate: fimNovo,
            author: currentUserName || 'Desconhecido',
            attachments: []
        });
        // addCard nasce em "A Fazer"; move pra coluna onde o botão foi clicado
        if (novoId && lane !== 'afazer') {
            const novoCard = state.cards.find(c => c.id === novoId);
            const pessoaDoNovo = form.querySelector('.pend-novo-pessoa').value;
            const irParaRaia = () => {
                moveCard(novoId, pessoaDoNovo, lane);
                persistCard(novoCard);
                renderPendencias();
            };
            // "Fazendo" exige início e término; se cancelar, fica em "A Fazer"
            if (novoCard && exigeDatasParaFazendo(novoCard, lane, pessoaDoNovo)) pedirDatasParaFazendo(novoCard, irParaRaia);
            else moveCard(novoId, pessoaDoNovo, lane);
        }

        renderPendencias();
        showToast('Tarefa criada.', 'success');
    };

    form.querySelector('.pend-novo-criar').addEventListener('click', criar);
    form.querySelector('.pend-novo-cancelar').addEventListener('click', () => form.remove());
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); criar(); }
        if (e.key === 'Escape') { e.preventDefault(); form.remove(); }
    });
}

window.addEventListener('error', (e) => {
    console.error('Erro capturado:', e.error || e.message);
    if (typeof state !== 'undefined' && state && state.errorLog) {
        logError(
            'Erro inesperado: ' + (e.message || 'desconhecido'),
            'Tente recarregar a página. Se continuar acontecendo, avise quem administra o quadro.'
        );
    }
});

window.addEventListener('unhandledrejection', (e) => {
    console.error('Promise rejeitada:', e.reason);
    if (typeof state !== 'undefined' && state && state.errorLog) {
        logError(
            'Falha em uma operação: ' + ((e.reason && e.reason.message) || 'erro desconhecido'),
            'Tente novamente. Se persistir, recarregue a página.'
        );
    }
});

document.addEventListener('DOMContentLoaded', async () => {

    // Atualiza o nome do departamento exibido (título da aba + cabeçalho),
    // conforme o ?dept= da URL. Funciona em qualquer página que inclua
    // esse script (board.html, login.html, páginas standalone).
    const deptLabel = DEPARTMENT_LABELS[CURRENT_DEPARTMENT] || DEPARTMENT_LABELS.programacao;
    const departmentLabelEl = document.getElementById('departmentLabel');
    if (departmentLabelEl) departmentLabelEl.textContent = `(${deptLabel})`;
    if (document.title.includes('MSE Board')) {
        document.title = `MSE Board (${deptLabel})${document.title.replace('MSE Board', '')}`;
    }

    // ==========================================
    // PÁGINA STANDALONE DE DASHBOARD (fora do MSE Board, embutida no Portal)
    // Detecta pelo atributo data-standalone-dashboard no <body> da página.
    // Só busca os dados e mostra o relatório — pula toda a inicialização
    // do quadro (login, drag-and-drop, sidebar, chat, etc).
    // ==========================================
    // PÁGINA SOLTA: RELATÓRIO DE BACKLOG (pronto pra impressão)
    if (document.body.dataset.standaloneRelatorio) {
        await tryInheritLoginFromSso();
        await loadState();

        let viewerEmail = null;
        try {
            const stored = JSON.parse(localStorage.getItem('mse_user'));
            viewerEmail = stored && stored.name;
        } catch (e) { /* sem sessão — relatório é só leitura mesmo */ }
        currentUserName = viewerEmail;

        const viewerLabelEl = document.getElementById('standaloneViewerLabel');
        if (viewerLabelEl) viewerLabelEl.textContent = viewerEmail || 'Visitante';

        carregarPessoasOcultasDaPendencia();
        carregarAtividadesForaDoRelatorio();
        ajustarCabecalhoDoDashboardSolto();
        renderPaginaDoRelatorio();

        ligarFiltrosDoRelatorio();

        const baixar = document.getElementById('relBaixarBtn');
        if (baixar) baixar.addEventListener('click', baixarRelatorioEmPdf);

        const atualizar = document.getElementById('relAtualizarBtn');
        if (atualizar) {
            atualizar.addEventListener('click', async () => {
                await loadState();
                renderPaginaDoRelatorio();
                showToast('Relatório atualizado.', 'success');
            });
        }

        return;
    }

    // PÁGINA SOLTA: REUNIÕES
    // Fora do quadro: herda o login do Portal, busca os dados e desenha só
    // esta tela. Abrir uma tarefa ou criar um item leva ao quadro e volta.
    if (document.body.dataset.standaloneReunioes) {
        await tryInheritLoginFromSso();
        await loadState();

        let viewerEmail = null;
        try {
            const stored = JSON.parse(localStorage.getItem('mse_user'));
            viewerEmail = stored && stored.name;
        } catch (e) { /* sem sessão — entra como visitante, só lendo */ }
        currentUserName = viewerEmail;

        // Só edita quem está cadastrado no quadro e não é Observador
        const membro = !!(viewerEmail && state.members && state.members[viewerEmail]);
        isObserver = !membro || getMemberRole(viewerEmail) === 'Observador';

        const viewerLabelEl = document.getElementById('standaloneViewerLabel');
        if (viewerLabelEl) {
            viewerLabelEl.textContent = viewerEmail
                ? `${viewerEmail}${isObserver ? ' (somente leitura)' : ''}`
                : 'Visitante (somente leitura)';
        }

        ajustarCabecalhoDoDashboardSolto();
        redesenharReunioes();

        // Mantém a tela em dia com quem mexe no quadro ao mesmo tempo, sem
        // puxar o card da mão de quem está arrastando ou digitando.
        setInterval(async () => {
            if (document.querySelector('.reu-card.is-dragging')) return;
            if (document.querySelector('.pend-novo-form')) return;
            if (reunioesDeptoAberto || reunioesEditando) return;
            if (document.querySelector('[contenteditable="true"]')) return;
            if (pendingCardSaves.size > 0) return;
            const frescos = await fetchCardsFromServer();
            const pessoas = await fetchPeopleFromServer();
            if (frescos === null || pessoas === null) return;
            if (JSON.stringify(frescos) === JSON.stringify(state.cards)
                && JSON.stringify(pessoas) === JSON.stringify(state.people)) return;
            state.cards = frescos;
            state.people = pessoas;
            redesenharReunioes();
        }, 8000);

        return;
    }

    // PÁGINA SOLTA: PENDÊNCIAS POR PESSOA
    // Mesmo caminho das outras páginas soltas: herda o login do Portal,
    // busca os dados e desenha só esta tela — sem quadro, sem chat.
    if (document.body.dataset.standalonePendencias) {
        await tryInheritLoginFromSso();
        await loadState();

        let viewerEmail = null;
        try {
            const stored = JSON.parse(localStorage.getItem('mse_user'));
            viewerEmail = stored && stored.name;
        } catch (e) { /* sem sessão — entra como visitante, só lendo */ }
        currentUserName = viewerEmail;

        const viewerLabelEl = document.getElementById('standaloneViewerLabel');
        if (viewerLabelEl) {
            viewerLabelEl.textContent = viewerEmail
                ? `${viewerEmail}${podeEditarPendencias() ? '' : ' (somente leitura)'}`
                : 'Visitante (somente leitura)';
        }

        // Depois de saber quem está olhando: a lista de escondidos é por
        // pessoa, então sem o e-mail em mãos ela viria da chave errada.
        carregarPessoasOcultasDaPendencia();

        ajustarCabecalhoDoDashboardSolto();
        renderPendencias();

        const filtro = document.getElementById('pendPersonFilter');
        if (filtro) {
            filtro.addEventListener('change', () => {
                pendenciasPersonFilter = filtro.value;
                renderPendencias();
            });
        }

        // Mantém a tela em dia com quem está mexendo no quadro ao mesmo tempo.
        // Não redesenha durante um arraste nem com um formulário aberto, pra
        // não puxar o card da mão de quem está usando.
        setInterval(async () => {
            if (document.querySelector('.pend-card.is-dragging')) return;
            if (document.querySelector('.pend-novo-form')) return;
            if (document.querySelector('[contenteditable="true"]')) return;
            const frescos = await fetchCardsFromServer();
            const pessoas = await fetchPeopleFromServer();
            if (frescos === null || pessoas === null) return;
            if (JSON.stringify(frescos) === JSON.stringify(state.cards)
                && JSON.stringify(pessoas) === JSON.stringify(state.people)) return;
            state.cards = frescos;
            state.people = pessoas;
            renderPendencias();
        }, 8000);

        return;
    }

    if (document.body.dataset.standaloneDashboard) {
        // Processa o token de SSO que o Portal manda na URL (?sso=...) —
        // sem isso, a sessão nunca era reconhecida no primeiro acesso vindo
        // direto do Portal, e todo mundo (até Admin) aparecia como Visitante.
        await tryInheritLoginFromSso();

        await loadState();

        // Descobre quem está vendo (mesma sessão SSO/local usada no board)
        // pra saber se essa pessoa pode editar (só quem é Admin no board).
        let viewerEmail = null;
        try {
            const stored = JSON.parse(localStorage.getItem('mse_user'));
            viewerEmail = stored && stored.name;
        } catch (e) { /* sem sessão, tudo bem — só não edita */ }
        currentUserName = viewerEmail;
        canEditDashboard = !!(viewerEmail && state.members && state.members[viewerEmail] === 'Admin');

        const viewerLabelEl = document.getElementById('standaloneViewerLabel');
        if (viewerLabelEl) {
            viewerLabelEl.textContent = viewerEmail
                ? `${viewerEmail}${canEditDashboard ? ' (Admin — pode editar)' : ' (somente leitura)'}`
                : 'Visitante (somente leitura)';
        }

        // Mostra de qual quadro são os dados e mantém o departamento ao trocar
        // de página. Sem isso, as duas páginas soltas ficam iguais na tela
        // (dá pra achar que é o mesmo quadro) e o link de uma pra outra jogava
        // a pessoa de volta pra Programação sem avisar.
        carregarPessoasOcultasDaPendencia();
        ajustarCabecalhoDoDashboardSolto();

        // Comentários particulares também funcionam na página solta do
        // Dashboard — é de lá que o Admin costuma escrever.
        setupComentariosParticulares();

        currentReportPeriod = 'day';
        renderDeliveryReport();

        document.querySelectorAll('.report-period-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                currentReportPeriod = btn.dataset.period;
                document.querySelectorAll('.report-period-btn').forEach(b => b.classList.toggle('is-current', b === btn));
                renderDeliveryReport();
            });
        });

        const bindIfExists = (id, event, handler) => {
            const el = document.getElementById(id);
            if (el) el.addEventListener(event, handler);
        };

        bindIfExists('reportDateFrom', 'change', renderDeliveryReport);
        bindIfExists('reportDateTo', 'change', renderDeliveryReport);
        bindIfExists('reportClearPeriodBtn', 'click', () => {
            document.getElementById('reportDateFrom').value = '';
            document.getElementById('reportDateTo').value = '';
            renderDeliveryReport();
        });
        bindIfExists('exportReportCsvBtn', 'click', exportDeliveryReportCsv);

        // Filtros da tabela "Tarefas por Responsável" (buscar, responsável,
        // status, limpar filtros) — na versão dentro do board isso já era
        // ligado em outra parte do código, que a página standalone pula.
        bindIfExists('taskSearchInput', 'input', renderDeliveryReport);
        bindIfExists('taskFilterPerson', 'change', renderDeliveryReport);
        bindIfExists('taskFilterLane', 'change', renderDeliveryReport);
        bindIfExists('taskFilterClearBtn', 'click', () => {
            document.getElementById('taskSearchInput').value = '';
            document.getElementById('taskFilterPerson').value = '';
            document.getElementById('taskFilterLane').value = '';
            renderDeliveryReport();
        });

        // Atualiza sozinho a cada 30s, pra ficar sincronizado com o que
        // está acontecendo no MSE Board sem precisar recarregar a página.
        setInterval(async () => {
            await loadState();
            renderDeliveryReport();
        }, 30000);

        return; // não continua pro resto da inicialização (login/board)
    }

    // SSO: se veio ?sso=<token> do portal, tenta herdar o login antes de tudo.
    const ssoResultado = await tryInheritLoginFromSso();
    if (ssoResultado === 'redirecting') return; // vai navegar pro quadro; para aqui

    await ensureBootstrapAdmin();

    const loginForm = document.getElementById('loginForm');
    const boardContainer = document.querySelector('.board-container');

    // ==========================================
    // 1. TELA DE LOGIN
    // ==========================================
    if (loginForm) {
        let isSignupMode = false;

        // Já existe uma sessão ativa? Então não precisa mostrar login: vai pro quadro.
        let sessaoAtual = null;
        try { sessaoAtual = JSON.parse(localStorage.getItem('mse_user')); } catch (e) {}
        if (sessaoAtual && sessaoAtual.name) {
            window.location.replace(boardUrl());
            return;
        }

        // Chegamos aqui = o SSO não entrou (sem token, inválido ou sem acesso).
        // Só agora revelamos o login manual, como segunda alternativa.
        revelarLoginManual();

        const rememberedRaw = localStorage.getItem('mse_remembered_creds');
        if (rememberedRaw) {
            try {
                const remembered = JSON.parse(rememberedRaw);
                document.getElementById('username').value = remembered.email || '';
                document.getElementById('rememberMe').checked = true;
                // Versões antigas guardavam a senha aqui: regrava sem ela
                if (remembered.password) localStorage.setItem('mse_remembered_creds', JSON.stringify({ email: remembered.email }));
            } catch (err) {
                localStorage.removeItem('mse_remembered_creds');
            }
        }

        // Se o acesso automático (SSO) falhou, mostra o motivo aqui na tela de login.
        const ssoErro = sessionStorage.getItem('mse_sso_error');
        if (ssoErro) {
            sessionStorage.removeItem('mse_sso_error');
            const msgEl = document.getElementById('loginMessage');
            if (msgEl) {
                msgEl.textContent = ssoMensagemDeErro(ssoErro);
                msgEl.className = 'login-message is-error';
                msgEl.style.display = 'block';
            }
        }

        document.getElementById('toggleModeBtn').addEventListener('click', () => {
            isSignupMode = !isSignupMode;
            document.getElementById('confirmPasswordGroup').style.display = isSignupMode ? 'flex' : 'none';
            document.getElementById('confirmPassword').required = isSignupMode;
            document.getElementById('forgotPasswordBtn').style.display = isSignupMode ? 'none' : 'block';
            document.getElementById('loginSubmitBtn').textContent = isSignupMode ? 'Criar Conta' : 'Entrar no Sistema';
            document.getElementById('toggleModeText').textContent = isSignupMode ? 'Já tem conta?' : 'Ainda não tem conta?';
            document.getElementById('toggleModeBtn').textContent = isSignupMode ? 'Entrar' : 'Criar conta';
            document.getElementById('loginMessage').style.display = 'none';
        });

        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();

            const email = document.getElementById('username').value.trim().toLowerCase();
            const password = document.getElementById('password').value;
            const msgEl = document.getElementById('loginMessage');
            msgEl.style.display = 'none';
            msgEl.className = 'login-message';

            if (!/^[^\s@]+@mse\.com\.br$/.test(email)) {
                msgEl.textContent = 'Use seu e-mail corporativo (@mse.com.br) para entrar.';
                msgEl.classList.add('is-error');
                msgEl.style.display = 'block';
                return;
            }

            const mostrarErro = (texto) => {
                msgEl.textContent = texto;
                msgEl.classList.add('is-error');
                msgEl.style.display = 'block';
            };
            const ERRO_CONEXAO = 'Não foi possível conectar ao servidor. Tente de novo em instantes.';

            if (email === 'admin@mse.com.br' && !veioDoPerfilDoDono()) {
                mostrarErro('Acesso não permitido para esta conta.');
                return;
            }

            let r = null;
            if (isSignupMode) {
                // ===== CRIAR CONTA =====
                const confirmPassword = document.getElementById('confirmPassword').value;
                if (password !== confirmPassword) { mostrarErro('As senhas não coincidem.'); return; }
                if (password.length < 6) { mostrarErro('Use uma senha com pelo menos 6 caracteres.'); return; }

                r = await authCall('signup', { email, password });
                if (!r) { mostrarErro(ERRO_CONEXAO); return; }
                if (!r.ok && r.reason !== 'pendente') {
                    mostrarErro(r.reason === 'existe'
                        ? 'Já existe uma conta com esse e-mail. Clique em "Entrar" em vez de criar conta.'
                        : r.reason === 'curta' ? 'Use uma senha com pelo menos 6 caracteres.'
                        : r.reason === 'portal' ? 'Você já tem acesso a este quadro pelo Portal MSE: entre por lá. Para usar senha aqui, clique em "Esqueci a senha" e peça ao administrador para liberar.'
                        : 'Não foi possível criar a conta.');
                    return;
                }
            } else {
                // ===== ENTRAR =====
                // Conferência da senha e bloqueio após 5 erros (15 min) ficam no servidor
                r = await authCall('login', { email, password });
                if (!r) { mostrarErro(ERRO_CONEXAO); return; }
                if (!r.ok && r.reason !== 'pendente') {
                    const minutos = r.minutos || 15;
                    mostrarErro(
                        r.reason === 'sem_conta' ? 'Não existe conta com esse e-mail ainda. Clique em "Criar conta" abaixo.'
                        : r.reason === 'bloqueado' ? `Muitas tentativas erradas. Tente novamente em ${minutos} minuto${minutos > 1 ? 's' : ''}.`
                        : r.reason === 'senha_padrao' ? 'A senha padrão desta conta foi desativada por segurança. Clique em "Esqueci a senha" para o administrador liberar uma nova.'
                        : 'Senha incorreta.'
                    );
                    return;
                }
            }

            // Lembrar senha (ou esquecer, se desmarcado)
            if (document.getElementById('rememberMe').checked) {
                localStorage.setItem('mse_remembered_creds', JSON.stringify({ email }));
            } else {
                localStorage.removeItem('mse_remembered_creds');
            }

            // Membro do quadro (ou primeiro acesso de um quadro vazio): o
            // servidor já criou a sessão — guarda o token e entra
            if (r.ok && r.token) {
                localStorage.setItem(SESSAO_KEY, r.token);
                localStorage.setItem('mse_user', JSON.stringify({
                    id: 'usr_' + Date.now(),
                    name: email,
                    role: r.role === 'Admin' ? 'Admin' : 'Membro'
                }));
                window.location.href = boardUrl();
                return;
            }

            // Conta existe (ou acabou de ser criada) mas ainda não foi aprovada
            // pelo Admin — o servidor já pôs na fila de aprovação
            msgEl.textContent = isSignupMode
                ? 'Conta criada! Agora é só aguardar a aprovação do administrador para acessar o quadro.'
                : 'Sua conta ainda está aguardando aprovação do administrador.';
            msgEl.classList.add('is-pending');
            msgEl.style.display = 'block';
        });

        document.getElementById('forgotPasswordBtn').addEventListener('click', async () => {
            const email = document.getElementById('username').value.trim().toLowerCase();
            const msgEl = document.getElementById('loginMessage');
            msgEl.style.display = 'none';
            msgEl.className = 'login-message';

            if (!/^[^\s@]+@mse\.com\.br$/.test(email)) {
                msgEl.textContent = 'Digite seu e-mail @mse.com.br no campo acima antes de solicitar a redefinição.';
                msgEl.classList.add('is-error');
                msgEl.style.display = 'block';
                return;
            }

            // A conta master não pede redefinição pros outros Admins (eles não podem mexer nela)
            if (email === CONTA_MASTER) {
                msgEl.textContent = 'A senha desta conta só pode ser redefinida pelo suporte do sistema (direto no servidor).';
                msgEl.classList.add('is-pending');
                msgEl.style.display = 'block';
                return;
            }

            const pedido = await authCall('pedir_redefinicao', { email });
            if (!pedido) {
                msgEl.textContent = 'Não foi possível conectar ao servidor. Tente de novo em instantes.';
                msgEl.classList.add('is-error');
                msgEl.style.display = 'block';
                return;
            }

            msgEl.textContent = 'Pedido de redefinição enviado ao administrador. Assim que ele liberar, você poderá definir uma nova senha no próximo login.';
            msgEl.classList.add('is-pending');
            msgEl.style.display = 'block';
        });
    }

    // ==========================================
    // 2. TELA DO QUADRO
    // ==========================================
    if (boardContainer) {
        let userData = JSON.parse(localStorage.getItem('mse_user'));

        // Sessão de admin@mse.com.br sem ter vindo do perfil do Matheus: derruba
        if (userData && userData.name === 'admin@mse.com.br' && !veioDoPerfilDoDono()) {
            localStorage.removeItem('mse_user');
            userData = null;
        }

        if (!userData) {
            document.body.innerHTML = `
                <div style="display:flex; align-items:center; justify-content:center; height:100vh; text-align:center; font-family:'IBM Plex Sans', sans-serif; padding:2rem;">
                    <div>
                        <h2 style="margin-bottom:0.8rem;">Acesso não autorizado</h2>
                        <p style="color:#666; max-width:420px;">Esta página só pode ser acessada através do Portal MSE. Volte ao portal e clique novamente no MSE Board.</p>
                    </div>
                </div>
            `;
            return;
        }

        document.getElementById('userNameDisplay').textContent = userData.name;
        const userBadge = document.getElementById('userBadge');
        userBadge.textContent = userData.role;
        userBadge.classList.add(userData.role === 'Admin' ? 'badge-admin' : 'badge-membro');

        currentUserName = userData.name;

        // Botão de acesso ao login manual — só aparece pro Matheus.
        // Pra qualquer outro usuário, o botão nem existe no DOM.
        const hiddenLoginAccessEl = document.querySelector('.matheus-admin-access-btn');
        if (hiddenLoginAccessEl) {
            if (userData.name === 'matheus.batista@mse.com.br') {
                hiddenLoginAccessEl.style.display = 'block';
                // Preserva o departamento atual — senão, ao clicar aqui e
                // logar de novo, ele sempre voltaria pro board de Programação.
                hiddenLoginAccessEl.href = CURRENT_DEPARTMENT === 'programacao'
                    ? 'login.html'
                    : `login.html?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}`;
                // Guarda a sessão atual ANTES de sair, pra o botão de voltar
                // (logo abaixo) conseguir restaurá-la depois num clique só.
                hiddenLoginAccessEl.addEventListener('click', () => {
                    localStorage.setItem(PERFIL_ANTERIOR_KEY, JSON.stringify({ ...userData, token: tokenDaSessao() }));
                    localStorage.removeItem('mse_user');
                    localStorage.removeItem(SESSAO_KEY);
                });
            } else {
                hiddenLoginAccessEl.remove();
            }
        }

        // Botão de VOLTAR pro perfil anterior — o caminho de volta do botão
        // acima. Sem ele, quem trocou pra conta de admin ficava sem saída:
        // o botão de cima só existe pro Matheus, então logado como
        // admin@mse.com.br ele é removido do DOM e não sobra nada na tela.
        // Aparece só quando existe uma sessão guardada de OUTRA pessoa.
        const voltarPerfilEl = document.querySelector('.voltar-perfil-btn');
        if (voltarPerfilEl) {
            let perfilAnterior = null;
            try {
                perfilAnterior = JSON.parse(localStorage.getItem(PERFIL_ANTERIOR_KEY));
            } catch (e) {
                localStorage.removeItem(PERFIL_ANTERIOR_KEY);
            }

            if (perfilAnterior && perfilAnterior.name && perfilAnterior.name !== userData.name) {
                voltarPerfilEl.style.display = 'block';
                voltarPerfilEl.title = `Voltar para ${perfilAnterior.name}`;
                voltarPerfilEl.addEventListener('click', (e) => {
                    e.preventDefault();
                    const { token: tokenAnterior, ...perfilSemToken } = perfilAnterior;
                    authCall('logout', {}); // encerra a sessão da conta de admin no servidor
                    localStorage.setItem('mse_user', JSON.stringify(perfilSemToken));
                    if (tokenAnterior) localStorage.setItem(SESSAO_KEY, tokenAnterior);
                    localStorage.removeItem(PERFIL_ANTERIOR_KEY);
                    // replace() em vez de href: não deixa o "voltar" do
                    // navegador cair de novo na sessão que acabou de sair.
                    window.location.replace(boardUrl());
                });
            } else {
                // Sessão guardada é da própria pessoa (ou está corrompida):
                // não serve pra nada, some com ela e com o botão.
                if (perfilAnterior) localStorage.removeItem(PERFIL_ANTERIOR_KEY);
                voltarPerfilEl.remove();
            }
        }

        // Itens do menu (Campos Personalizados, Integrações e Webhooks,
        // Backup & Exportação, Importar do Trello, Backup no Servidor) —
        // visíveis só pro admin@mse.com.br. Pra qualquer outro usuário
        // (mesmo Admin), o item nem existe no DOM.
        if (userData.name === 'admin@mse.com.br') {
            document.querySelectorAll('.admin-only-nav-item').forEach(item => {
                item.style.display = 'flex';
            });
        } else {
            document.querySelectorAll('.admin-only-nav-item').forEach(item => item.remove());
        }

        // Menu lateral inteiro — visibilidade decidida depois do loadState()
        // mais abaixo, já que precisa saber se a pessoa é Admin.

        // Botão "Adicionar Membros" no menu de cima — só aparece pra Admin.
        // Precisa rodar DEPOIS do loadState() mais abaixo, pra state.members
        // já estar carregado do servidor (por isso a chamada real fica lá embaixo).

        // Rodapé do menu lateral (só existe se o menu não tiver sido removido acima)
        if (document.getElementById('sidebarFootName')) {
            document.getElementById('sidebarFootName').textContent = userData.name;
            document.getElementById('sidebarFootRole').textContent = userData.role;
            document.getElementById('sidebarFootAvatar').innerHTML = `<img src="${getAvatarUrl(userData.name, 68)}" alt="${escapeHtml(userData.name)}" style="width:100%; height:100%; object-fit:cover; border-radius:inherit;">`;

            document.getElementById('sidebarFootAvatar').addEventListener('click', () => {
                document.getElementById('myAvatarFileInput').click();
            });

            document.getElementById('myAvatarFileInput').addEventListener('change', async (e) => {
                const file = e.target.files[0];
                if (!file) return;
                const dataUrl = await processSingleFile(file);
                setCustomAvatar(currentUserName, dataUrl);
                e.target.value = '';
                showToast('Sua foto de perfil foi atualizada!', 'success');
            });
        }

        // Fecha a gaveta do menu mobile — função em escopo aberto porque é
        // usada tanto aqui embaixo quanto no clique dos itens do menu.
        // Não faz nada se a sidebar não existir (removida pra quem não é admin).
        const closeMobileSidebar = () => {
            const sidebarEl = document.getElementById('sidebar');
            if (sidebarEl) sidebarEl.classList.remove('is-mobile-open');
        };

        // Toggle do menu lateral (só existe se o menu não tiver sido removido acima)
        if (document.getElementById('sidebarToggle')) {
            document.getElementById('sidebarToggle').addEventListener('click', () => {
                document.getElementById('sidebar').classList.toggle('is-collapsed');
                // Ao mudar a largura da sidebar, o espaço visível do quadro muda —
                // sem resetar a rolagem, sobrava um pedacinho cortado de coluna
                // "espremido" entre a sidebar e a primeira coluna visível.
                const peopleGridEl = document.getElementById('peopleGrid');
                if (peopleGridEl) peopleGridEl.scrollLeft = 0;
            });

            // Menu lateral em telas pequenas: vira uma gaveta (some por padrão, abre com o hambúrguer)
            const sidebarEl = document.getElementById('sidebar');
            const sidebarBackdropEl = document.getElementById('sidebarBackdrop');
            const openMobileSidebar = () => {
                sidebarEl.classList.add('is-mobile-open');
            };
            document.getElementById('mobileSidebarToggle').addEventListener('click', openMobileSidebar);
            sidebarBackdropEl.addEventListener('click', closeMobileSidebar);
        }

        // Ações do menu lateral
        document.querySelectorAll('.nav-item[data-action]').forEach(item => {
            item.addEventListener('click', (e) => {
                e.preventDefault();
                closeMobileSidebar();
                const action = item.dataset.action;

                if (action === 'settings') {
                    document.getElementById('unsplashKeyInput').value = localStorage.getItem('mse_unsplash_key') || '';
                    document.getElementById('bgPhotoInput').value = '';
                    document.getElementById('settingsModal').style.display = 'flex';
                } else if (action === 'export') {
                    exportBoardData();
                } else if (action === 'import-trello') {
                    if (getMemberRole(currentUserName) !== 'Admin') {
                        showToast('Somente administradores podem importar dados do Trello.');
                    } else {
                        document.getElementById('trelloImportFile').value = '';
                        document.getElementById('trelloImportProgress').textContent = '';
                        document.getElementById('importTrelloModal').style.display = 'flex';
                    }
                } else if (action === 'server-backup') {
                    if (getMemberRole(currentUserName) !== 'Admin') {
                        showToast('Somente administradores podem gerenciar backups no servidor.');
                    } else {
                        renderBackupsList();
                        document.getElementById('serverBackupModal').style.display = 'flex';
                    }
                } else if (action === 'views') {
                    openViewsModal();
                } else if (action === 'members') {
                    if (getMemberRole(currentUserName) !== 'Admin') {
                        showToast('Somente administradores podem gerenciar membros.');
                    } else {
                        renderMembersList();
                        renderPendingApprovalsList();
                        renderPasswordResetList();
                        document.getElementById('membersModal').style.display = 'flex';
                    }
                } else if (action === 'automation') {
                    document.getElementById('autoMoveToggle').checked = !!state.settings.autoMoveOnComplete;
                    document.getElementById('automationModal').style.display = 'flex';
                } else if (action === 'fields') {
                    renderFieldsList();
                    document.getElementById('fieldsModal').style.display = 'flex';
                } else if (action === 'analytics') {
                    renderAnalytics();
                    document.getElementById('analyticsModal').style.display = 'flex';
                } else if (action === 'audit') {
                    renderAuditList();
                    document.getElementById('auditModal').style.display = 'flex';
                } else if (action === 'webhooks') {
                    document.getElementById('webhookUrlInput').value = localStorage.getItem('mse_webhook_url') || '';
                    document.getElementById('webhooksModal').style.display = 'flex';
                } else if (action === 'errors') {
                    renderErrorLogList();
                    document.getElementById('errorLogModal').style.display = 'flex';
                } else if (action === 'delivery-report') {
                    currentReportPeriod = 'day';
                    document.querySelectorAll('.report-period-btn').forEach(b => b.classList.toggle('is-current', b.dataset.period === 'day'));
                    renderDeliveryReport();
                    document.getElementById('deliveryReportModal').style.display = 'flex';
                } else if (action === 'delivery-stats') {
                    currentReportPeriod = 'day';
                    document.querySelectorAll('.report-period-btn').forEach(b => b.classList.toggle('is-current', b.dataset.period === 'day'));
                    renderDeliveryReport();
                    document.getElementById('deliveryStatsModal').style.display = 'flex';
                } else if (action === 'due-alerts') {
                    renderDueAlertsList();
                    document.getElementById('dueAlertsModal').style.display = 'flex';
                } else if (action === 'preferences') {
                    openPreferencesModal();
                } else if (action === 'presentation') {
                    enterPresentationMode();
                } else if (action === 'trash') {
                    renderTrashList();
                    document.getElementById('trashModal').style.display = 'flex';
                } else if (action === 'templates') {
                    renderTemplatesList();
                    document.getElementById('templatesModal').style.display = 'flex';
                } else if (action === 'labels') {
                    renderLabelsList();
                    document.getElementById('labelsModal').style.display = 'flex';
                }
            });
        });

        document.getElementById('exitPresentationBtn').addEventListener('click', exitPresentationMode);

        // Chat / Mensagens Privadas
        document.getElementById('chatToggleBtn').addEventListener('click', () => {
            const panel = document.getElementById('chatPanel');
            const isOpen = panel.style.display === 'flex';
            if (isOpen) {
                panel.style.display = 'none';
            } else {
                renderChatChannelOptions();
                renderChatMessages();
                panel.style.display = 'flex';
                document.getElementById('chatUnreadBadge').style.display = 'none';
            }
        });

        document.getElementById('closeChatPanelBtn').addEventListener('click', () => {
            document.getElementById('chatPanel').style.display = 'none';
        });

        document.getElementById('chatChannelSelect').addEventListener('change', renderChatMessages);

        // Usuários do Quadro
        document.getElementById('onlineUsersBtn').addEventListener('click', () => {
            renderUsersList();
            document.getElementById('deleteAllUsersBtn').style.display =
                getMemberRole(currentUserName) === 'Admin' ? 'block' : 'none';
            document.getElementById('usersModal').style.display = 'flex';
        });

        document.getElementById('closeUsersModalBtn').addEventListener('click', () => {
            document.getElementById('usersModal').style.display = 'none';
        });

        document.getElementById('deleteAllUsersBtn').addEventListener('click', () => {
            const others = (state.knownUsers || []).filter(u => u !== currentUserName);
            if (others.length === 0) {
                showToast('Não há outras pessoas para excluir.');
                return;
            }

            showConfirm(`Excluir TODAS as ${others.length} outras pessoas deste quadro? Elas perdem o acesso imediatamente. Essa ação não pode ser desfeita.`, () => {
                others.forEach(email => {
                    delete state.members[email];
                    delete state.customAvatars[email];
                });
                authCall('remove', { emails: others });
                state.knownUsers = state.knownUsers.filter(u => u === currentUserName);
                saveState();
                logAudit(`Excluiu todas as outras pessoas do quadro (${others.length})`);
                renderUsersList();
                renderOnlineUsers(currentUserName);
                updatePendingApprovalsBadge();
                showToast('Todas as outras pessoas foram excluídas.', 'success');
            });
        });

        function handleSendChatMessage(attachment) {
            const input = document.getElementById('chatMessageInput');
            const text = input.value.trim();
            if (!text && !attachment) return;
            const channel = document.getElementById('chatChannelSelect').value || null;
            sendMessage(text, channel, attachment);
            input.value = '';
            renderChatChannelOptions();
            renderChatMessages();

            if (channel === MIA_AI_ID && text) {
                sendToMiaAI(text);
            }
        }

        document.getElementById('chatSendBtn').addEventListener('click', () => handleSendChatMessage());
        document.getElementById('chatMessageInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); handleSendChatMessage(); }
        });

        document.getElementById('chatAttachBtn').addEventListener('click', () => {
            document.getElementById('chatFileInput').click();
        });

        document.getElementById('chatFileInput').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            showToast('Enviando arquivo...');
            const isImage = file.type.startsWith('image/');
            const dataUrl = await processSingleFile(file);
            const serverUrl = await uploadFileToServer(file.name, dataUrl);

            const attachment = { name: file.name, url: serverUrl || dataUrl, isImage };
            handleSendChatMessage(attachment);
            e.target.value = '';
        });

        // Membros e Permissões
        document.getElementById('closeMembersModalBtn').addEventListener('click', () => {
            document.getElementById('membersModal').style.display = 'none';
        });

        document.getElementById('newMemberForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const name = document.getElementById('newMemberName').value.trim();
            const role = document.getElementById('newMemberRole').value;
            if (!name) return;
            setMemberRole(name, role);
            document.getElementById('newMemberName').value = '';
            renderMembersList();
            renderBoard();
            if (name === currentUserName) location.reload();
        });

        // Visualizações
        document.getElementById('closeViewsModalBtn').addEventListener('click', () => {
            document.getElementById('viewsModal').style.display = 'none';
        });

        document.querySelectorAll('.view-option-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                currentView = btn.dataset.view;
                localStorage.setItem(`mse_view_${currentUserName}`, currentView);
                document.getElementById('viewsModal').style.display = 'none';
                renderBoard();
            });
        });

        // Automação
        document.getElementById('closeAutomationModalBtn').addEventListener('click', () => {
            document.getElementById('automationModal').style.display = 'none';
        });

        document.getElementById('autoMoveToggle').addEventListener('change', (e) => {
            state.settings.autoMoveOnComplete = e.target.checked;
            saveState();
        });

        // Campos Personalizados
        document.getElementById('closeFieldsModalBtn').addEventListener('click', () => {
            document.getElementById('fieldsModal').style.display = 'none';
        });

        document.getElementById('newFieldForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const name = document.getElementById('newFieldName').value.trim();
            const type = document.getElementById('newFieldType').value;
            if (!name) return;
            addCustomField(name, type);
            document.getElementById('newFieldName').value = '';
            renderFieldsList();
        });

        // Analytics
        document.getElementById('closeAnalyticsModalBtn').addEventListener('click', () => {
            document.getElementById('analyticsModal').style.display = 'none';
        });

        // Auditoria
        document.getElementById('closeAuditModalBtn').addEventListener('click', () => {
            document.getElementById('auditModal').style.display = 'none';
        });

        // Webhooks
        document.getElementById('closeWebhooksModalBtn').addEventListener('click', () => {
            document.getElementById('webhooksModal').style.display = 'none';
        });

        document.getElementById('saveWebhookBtn').addEventListener('click', () => {
            const url = document.getElementById('webhookUrlInput').value.trim();
            localStorage.setItem('mse_webhook_url', url);
            document.getElementById('webhooksModal').style.display = 'none';
            showToast('Webhook salvo com sucesso!', 'success');
        });

        // Preferências
        document.getElementById('closePreferencesModalBtn').addEventListener('click', () => {
            document.getElementById('preferencesModal').style.display = 'none';
        });

        document.querySelectorAll('.theme-option-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                applyTheme(btn.dataset.themeChoice);
                markCurrentThemeButton();
            });
        });

        document.getElementById('notificationsToggle').addEventListener('change', (e) => {
            localStorage.setItem(`mse_notifications_${currentUserName}`, e.target.checked ? '1' : '0');
        });

        // Aparência
        document.querySelectorAll('.accent-swatch[data-accent]').forEach(btn => {
            btn.addEventListener('click', () => {
                applyAccentColor(btn.dataset.accent);
                markCurrentAccentSwatch();
            });
        });

        document.getElementById('customAccentInput').addEventListener('input', (e) => {
            applyAccentColor(e.target.value);
            markCurrentAccentSwatch();
        });

        document.querySelectorAll('.corner-option-btn').forEach(btn => {
            btn.addEventListener('click', () => applyCorners(btn.dataset.corners));
        });

        document.querySelectorAll('.density-option-btn').forEach(btn => {
            btn.addEventListener('click', () => applyDensity(btn.dataset.density));
        });

        document.getElementById('grainToggle').addEventListener('change', (e) => {
            applyGrain(e.target.checked);
        });

        document.getElementById('resetAppearanceBtn').addEventListener('click', () => {
            localStorage.removeItem(`mse_accent_${currentUserName}`);
            localStorage.removeItem(`mse_corners_${currentUserName}`);
            localStorage.removeItem(`mse_density_${currentUserName}`);
            localStorage.removeItem(`mse_grain_${currentUserName}`);
            loadAppearancePrefs();
            openPreferencesModal();
            showToast('Aparência restaurada ao padrão.');
        });

        // Central de Erros
        document.getElementById('closeErrorLogModalBtn').addEventListener('click', () => {
            document.getElementById('errorLogModal').style.display = 'none';
        });

        document.getElementById('clearErrorLogBtn').addEventListener('click', () => {
            state.errorLog = [];
            saveState();
            updateErrorLogBadge();
            renderErrorLogList();
            showToast('Registro de erros limpo.');
        });

        // Relatório de Entregas
        document.getElementById('closeDeliveryReportModalBtn').addEventListener('click', () => {
            document.getElementById('deliveryReportModal').style.display = 'none';
        });

        document.getElementById('closeDeliveryStatsModalBtn').addEventListener('click', () => {
            document.getElementById('deliveryStatsModal').style.display = 'none';
        });

        document.querySelectorAll('.report-period-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                currentReportPeriod = btn.dataset.period;
                document.querySelectorAll('.report-period-btn').forEach(b => b.classList.toggle('is-current', b === btn));
                renderDeliveryReport();
            });
        });

        document.getElementById('reportDateFrom').addEventListener('change', renderDeliveryReport);
        document.getElementById('reportDateTo').addEventListener('change', renderDeliveryReport);
        document.getElementById('reportClearPeriodBtn').addEventListener('click', () => {
            document.getElementById('reportDateFrom').value = '';
            document.getElementById('reportDateTo').value = '';
            renderDeliveryReport();
        });

        document.getElementById('taskSearchInput').addEventListener('input', renderDeliveryReport);
        document.getElementById('taskFilterPerson').addEventListener('change', renderDeliveryReport);
        document.getElementById('taskFilterLane').addEventListener('change', renderDeliveryReport);
        document.getElementById('taskFilterClearBtn').addEventListener('click', () => {
            document.getElementById('taskSearchInput').value = '';
            document.getElementById('taskFilterPerson').value = '';
            document.getElementById('taskFilterLane').value = '';
            renderDeliveryReport();
        });

        document.getElementById('exportReportCsvBtn').addEventListener('click', exportDeliveryReportCsv);

        // Alertas de Vencimento
        document.getElementById('closeDueAlertsModalBtn').addEventListener('click', () => {
            document.getElementById('dueAlertsModal').style.display = 'none';
        });

        // Importar do Trello
        document.getElementById('closeImportTrelloModalBtn').addEventListener('click', () => {
            document.getElementById('importTrelloModal').style.display = 'none';
        });

        document.getElementById('startTrelloImportBtn').addEventListener('click', async () => {
            const fileInput = document.getElementById('trelloImportFile');
            const file = fileInput.files[0];
            const progressEl = document.getElementById('trelloImportProgress');

            if (!file) {
                showToast('Escolha o arquivo .json exportado do Trello primeiro.');
                return;
            }

            const includeArchived = document.getElementById('importArchivedToggle').checked;

            try {
                progressEl.textContent = 'Lendo arquivo...';
                const text = await file.text();
                const trelloData = JSON.parse(text);
                await importFromTrello(trelloData, includeArchived, progressEl);
            } catch (err) {
                console.error('Erro ao importar do Trello:', err);
                progressEl.textContent = 'Falha ao ler o arquivo. Confira se é mesmo um export .json do Trello.';
                logError('Falha ao importar do Trello', 'Confira se o arquivo é um export JSON válido (menu do Trello → Exportar como JSON).');
            }
        });

        // Backup no Servidor
        document.getElementById('closeServerBackupModalBtn').addEventListener('click', () => {
            document.getElementById('serverBackupModal').style.display = 'none';
        });

        document.getElementById('createBackupNowBtn').addEventListener('click', async () => {
            showToast('Gerando backup no servidor...');
            const res = await apiCall('backup.php', {});
            if (res && res.success) {
                showToast(`Backup criado: ${res.arquivo}`, 'success');
                renderBackupsList();
            } else {
                showToast('Falha ao gerar backup. Veja a Central de Erros.');
            }
        });

        // Lixeira
        document.getElementById('closeTrashModalBtn').addEventListener('click', () => {
            document.getElementById('trashModal').style.display = 'none';
        });

        // Modelos de Post-it
        document.getElementById('closeTemplatesModalBtn').addEventListener('click', () => {
            document.getElementById('templatesModal').style.display = 'none';
        });

        document.getElementById('saveAsTemplateBtn').addEventListener('click', saveCurrentFormAsTemplate);

        document.getElementById('templateSelect').addEventListener('change', (e) => {
            if (e.target.value) applyTemplateToForm(e.target.value);
        });

        // Etiquetas
        document.getElementById('closeLabelsModalBtn').addEventListener('click', () => {
            document.getElementById('labelsModal').style.display = 'none';
        });

        document.getElementById('newLabelForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const name = document.getElementById('newLabelName').value.trim();
            const color = document.getElementById('newLabelColor').value;
            if (!name) return;
            addLabel(name, color);
            document.getElementById('newLabelName').value = '';
            renderLabelsList();
            renderBoard();
        });

        await loadState();

        const isAdminViewer = getMemberRole(userData.name) === 'Admin';

        // Menu lateral — existe nos quadros de PLANEJAMENTO e PROGRAMAÇÃO,
        // só pra conta admin@mse.com.br. NÃO basta ter papel de Admin: o
        // quadro tem vários Admins (que criam post-its, gerenciam membros
        // pelo botão do menu de cima), mas as ferramentas do menu lateral
        // (backup, auditoria, webhooks, log de erros) ficam só nessa conta.
        //
        // A checagem é pelo e-mail de propósito, não pelo papel: papel é por
        // departamento (state.members vem do board_state de cada um), então
        // checar papel deixaria a regra frouxa conforme quem foi promovido
        // em Planejamento.
        //
        // Pra qualquer outra pessoa continua escondido — já nasce assim no
        // HTML, o que evita o "flash" de aparecer e sumir ao carregar a
        // página. Aqui é só display:none e não .remove() porque mais abaixo
        // o código mexe em #sidebarFootRole e #sidebarFootAvatar (que vivem
        // dentro da sidebar) sem checar se existem — removendo, quebraria.
        const podeVerMenuLateral = userData.name === BOOTSTRAP_ADMIN_EMAIL;
        const sidebarEl = document.getElementById('sidebar');
        const mobileToggleEl = document.getElementById('mobileSidebarToggle');
        if (podeVerMenuLateral) {
            if (sidebarEl) sidebarEl.style.display = '';
            if (mobileToggleEl) mobileToggleEl.style.display = '';
        }

        // Botão "Adicionar Membros" no menu de cima — só aparece pra Admin.
        // Roda aqui (depois do loadState) porque precisa de state.members
        // já carregado do servidor pra saber o papel de quem está vendo.
        // Histórico de excluídos — também só pra Admin, nos dois quadros.
        setupHistoricoExcluidos(isAdminViewer);

        const addMembersBtnEl = document.getElementById('addMembersBtn');
        if (addMembersBtnEl) {
            if (isAdminViewer) {
                addMembersBtnEl.style.display = 'inline-flex';
                addMembersBtnEl.addEventListener('click', () => {
                    renderMembersList();
                    renderPendingApprovalsList();
                    renderPasswordResetList();
                    document.getElementById('membersModal').style.display = 'flex';
                });
            } else {
                addMembersBtnEl.style.display = 'none';
            }
        }

        // Botão "Tarefas Recorrentes" — só no quadro de Planejamento, e lá
        // aparece pra todo mundo. Roda depois do loadState() porque precisa de
        // state.cards/state.people pra montar a lista e pra decidir o reinício.
        // Retoma o foco de antes, se a pessoa ainda existir. Vem antes do
        // primeiro renderBoard pra o quadro já nascer no modo certo.
        carregarFocoSalvo();

        setupTarefasRecorrentes();

        // Comentários particulares (sino do cabeçalho + modais). Também só no
        // Planejamento, e também depois do loadState — precisa de
        // state.members pra saber quem é Admin.
        setupComentariosParticulares();

        // Quem NÃO está cadastrado em "Membros e Permissões" não foi convidado — só pode
        // ver o Dashboard, e nada mais (sem acessar o quadro, colunas ou post-its).
        const isInvited = !!state.members[userData.name];

        if (!isInvited) {
            if (!state.visitorLog) state.visitorLog = {};
            state.visitorLog[userData.name] = Date.now();
            saveState();
            document.body.classList.add('dashboard-only-mode');
            renderDeliveryReport();
            document.getElementById('deliveryReportModal').style.display = 'flex';
            return;
        }

        const effectiveRole = getMemberRole(userData.name);
        if (effectiveRole !== userData.role) {
            userData.role = effectiveRole;
            localStorage.setItem('mse_user', JSON.stringify(userData));
            userBadge.textContent = effectiveRole;
            userBadge.classList.remove('badge-admin', 'badge-membro');
            userBadge.classList.add(effectiveRole === 'Admin' ? 'badge-admin' : 'badge-membro');
            document.getElementById('sidebarFootRole').textContent = effectiveRole;
        }

        renderOnlineUsers(userData.name);
        updatePendingApprovalsBadge();
        updateErrorLogBadge();

        // Agora que os dados salvos (incluindo fotos customizadas) já foram carregados,
        // atualiza o avatar do rodapé com a foto correta (evita voltar ao ícone genérico)
        document.getElementById('sidebarFootAvatar').innerHTML = `<img src="${getAvatarUrl(currentUserName, 68)}" alt="${escapeHtml(currentUserName)}" style="width:100%; height:100%; object-fit:cover; border-radius:inherit;">`;

        if (getMemberRole(currentUserName) === 'Admin') {
            const nApprovals = (state.pendingApprovals || []).length;
            const nResets = pedidosDeRedefinicaoVisiveis().length;
            if (nApprovals > 0 || nResets > 0) {
                const parts = [];
                if (nApprovals > 0) parts.push(`${nApprovals} solicitaç${nApprovals > 1 ? 'ões' : 'ão'} de acesso`);
                if (nResets > 0) parts.push(`${nResets} pedido${nResets > 1 ? 's' : ''} de redefinição de senha`);
                showToast(`${parts.join(' e ')} aguardando você — veja em Membros e Permissões.`);
            }
        }

        currentView = localStorage.getItem(`mse_view_${currentUserName}`) || 'kanban';
        applyTheme(localStorage.getItem(`mse_theme_${currentUserName}`) || 'light');
        loadAppearancePrefs();
        applyObserverMode();
        applyBoardBackground();
        renderGradientPresets();
        renderBoard();
        startAutoRefresh();
        abrirPedidoDaUrlDeReunioes();
        if (!isAnyModalOpen()) mostrarCardsDaMiaPendentes(); // cards da MIA que chegaram enquanto a pessoa estava fora

        updateDueAlertsBadge();
        const dueAlerts = computeDueAlerts();
        const nDueTotal = dueAlerts.overdue.length + dueAlerts.dueToday.length + dueAlerts.dueTomorrow.length;
        if (nDueTotal > 0) {
            if (getMemberRole(currentUserName) === 'Admin') {
                const namesCount = {};
                [...dueAlerts.overdue, ...dueAlerts.dueToday, ...dueAlerts.dueTomorrow].forEach(c => {
                    const names = (c.assignees && c.assignees.length > 0) ? c.assignees : ['Sem responsável'];
                    names.forEach(n => {
                        const label = n === 'Sem responsável' ? n : deriveNameFromEmail(n);
                        namesCount[label] = (namesCount[label] || 0) + 1;
                    });
                });
                const namesList = Object.entries(namesCount).map(([n, c]) => `${n} (${c})`).join(', ');
                showToast(`<i class="fa-solid fa-triangle-exclamation"></i> Tarefas atrasadas/vencendo: ${namesList} — veja em Alertas de Vencimento.`);
            } else {
                const parts = [];
                if (dueAlerts.overdue.length > 0) parts.push(`${dueAlerts.overdue.length} atrasado${dueAlerts.overdue.length > 1 ? 's' : ''}`);
                if (dueAlerts.dueToday.length > 0) parts.push(`${dueAlerts.dueToday.length} vencendo hoje`);
                if (dueAlerts.dueTomorrow.length > 0) parts.push(`${dueAlerts.dueTomorrow.length} vencendo amanhã`);
                showToast(`Você tem tarefas ${parts.join(', ')} — veja em Alertas de Vencimento.`);
            }
        }

        // Atalhos de teclado
        document.addEventListener('keydown', (e) => {
            // Ignora combinações com Ctrl/Cmd/Alt (ex: Ctrl+C pra copiar) —
            // sem isso, apertar Ctrl+C enquanto tinha um post-it "hover"
            // disparava o atalho de arquivar (tecla C sozinha), fechando o
            // card sem querer bem na hora de copiar o texto de dentro dele.
            if (e.ctrlKey || e.metaKey || e.altKey) return;

            const active = document.activeElement;
            const isTyping = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);
            if (isTyping) return;

            const anyModalOpen = document.querySelector('.modal[style*="flex"]');
            if (anyModalOpen) return;

            if (e.code === 'Space') {
                if (hoveredCardId) {
                    e.preventDefault();
                    toggleAssignee(hoveredCardId, userData.name);
                    renderBoard();
                }
            } else if (e.key.toLowerCase() === 'c') {
                if (hoveredCardId) {
                    e.preventDefault();
                    archiveCard(hoveredCardId);
                    hoveredCardId = null;
                    renderBoard();
                    showToast('Cartão arquivado. Veja em "Arquivados".');
                }
            } else if (e.key.toLowerCase() === 'f') {
                e.preventDefault();
                document.getElementById('searchInput').focus();
            }
        });

        // Personalização de Fundo (Configurações)

        document.getElementById('closeSettingsModalBtn').addEventListener('click', () => {
            document.getElementById('settingsModal').style.display = 'none';
        });

        document.getElementById('resetBgBtn').addEventListener('click', () => {
            localStorage.removeItem(`mse_board_bg_${currentUserName}`);
            applyBoardBackground();
            document.getElementById('settingsModal').style.display = 'none';
            showToast('Fundo restaurado ao padrão.');
        });

        document.getElementById('bgPhotoInput').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            // GIFs animados costumam ser grandes, e o localStorage do navegador
            // tem um limite pequeno (geralmente uns 5 MB no total). Avisa antes
            // de tentar, pra não falhar silenciosamente.
            const maxSizeMb = 4;
            if (file.size > maxSizeMb * 1024 * 1024) {
                showToast(`Esse arquivo tem ${(file.size / 1024 / 1024).toFixed(1)} MB — o limite é ${maxSizeMb} MB (o navegador não consegue guardar arquivos maiores como fundo). Tente um GIF/imagem menor.`, 'error');
                e.target.value = '';
                return;
            }

            const dataUrl = await processSingleFile(file);
            const ok = setBoardBackground('image', dataUrl);
            if (ok) {
                document.getElementById('settingsModal').style.display = 'none';
                showToast('Fundo atualizado com sucesso!', 'success');
            } else {
                showToast('Não foi possível salvar esse fundo — o arquivo é grande demais para o navegador guardar. Tente um menor.', 'error');
            }
        });

        document.getElementById('unsplashSearchBtn').addEventListener('click', async () => {
            const key = document.getElementById('unsplashKeyInput').value.trim();
            const query = document.getElementById('unsplashSearchInput').value.trim();
            const resultsDiv = document.getElementById('unsplashResults');

            if (!key) {
                resultsDiv.innerHTML = '<p class="unsplash-note">Cole sua Access Key da Unsplash API para buscar fotos (gratuita em unsplash.com/developers).</p>';
                return;
            }
            if (!query) return;

            localStorage.setItem('mse_unsplash_key', key);
            resultsDiv.innerHTML = '<p class="unsplash-note">Buscando...</p>';

            try {
                const res = await fetch(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=9`, {
                    headers: { Authorization: `Client-ID ${key}` }
                });
                const data = await res.json();

                if (!data.results || data.results.length === 0) {
                    resultsDiv.innerHTML = '<p class="unsplash-note">Nenhuma foto encontrada.</p>';
                    return;
                }

                resultsDiv.innerHTML = '';
                data.results.forEach(photo => {
                    const img = document.createElement('img');
                    img.src = photo.urls.small;
                    img.alt = photo.alt_description || query;
                    img.addEventListener('click', () => {
                        setBoardBackground('image', photo.urls.regular);
                        document.getElementById('settingsModal').style.display = 'none';
                        showToast('Fundo atualizado com sucesso!', 'success');
                    });
                    resultsDiv.appendChild(img);
                });
            } catch (err) {
                resultsDiv.innerHTML = '<p class="unsplash-note">Erro ao buscar. Verifique sua Access Key.</p>';
                logError(
                    'Falha ao buscar fotos no Unsplash',
                    'Confira se a Access Key colada em Configurações é válida (gere uma gratuita em unsplash.com/developers) e se você tem conexão com a internet.'
                );
            }
        });

        // Cartões Arquivados
        document.getElementById('archivedBtn').addEventListener('click', () => {
            renderArchivedList();
            document.getElementById('archivedModal').style.display = 'flex';
        });

        document.getElementById('closeArchivedModalBtn').addEventListener('click', () => {
            document.getElementById('archivedModal').style.display = 'none';
        });

        // Fecha modais clicando fora — MENOS os que têm formulário longo, onde
        // um clique fora por acidente apagaria tudo que já foi digitado. O caso
        // que motivou isso: selecionar texto arrastando o mouse e soltar o botão
        // fora da caixa conta como clique no fundo. Nesses, só o X fecha.
        // viewCardModal = o post-it aberto (com os painéis de resumo e e-mail): só o X fecha.
        const MODAIS_QUE_SO_FECHAM_NO_X = ['cardModal', 'privateCommentModal', 'viewCardModal'];
        document.querySelectorAll('.modal').forEach(modal => {
            if (MODAIS_QUE_SO_FECHAM_NO_X.includes(modal.id)) return;
            modal.addEventListener('click', (e) => {
                if (e.target === modal) modal.style.display = 'none';
            });
        });

        const personModal = document.getElementById('personModal');
        const cardModal = document.getElementById('cardModal');

        document.getElementById('addPersonBtn').addEventListener('click', () => {
            openPersonModalForCreate();
        });

        document.getElementById('closePersonModalBtn').addEventListener('click', () => {
            personModal.style.display = 'none';
        });

        document.getElementById('openModalBtn').addEventListener('click', () => {
            openCardModalForCreate();
        });

        document.getElementById('closeModalBtn').addEventListener('click', () => {
            // Guarda o que estava escrito antes de fechar: fechar no X não é
            // "descartar", é só sair. Ao reabrir, o rascunho volta com um aviso
            // e um botão pra descartar de propósito.
            salvarRascunhoDaTarefa();
            cardModal.style.display = 'none';
            if (voltarParaReunioes()) location.href = urlDeReunioes();
        });

        // Clicar fora fecha o modal de PESSOA (formulário curto, pouco a perder),
        // mas NÃO o de tarefa. Motivo: ao selecionar texto arrastando o mouse
        // dentro do formulário, se o botão é solto fora da caixa o navegador
        // conta isso como clique no fundo — e o formulário inteiro ia embora
        // no meio da digitação. No de tarefa, só o X fecha.
        window.addEventListener('click', (e) => {
            if (e.target === personModal) personModal.style.display = 'none';
        });

        document.getElementById('newPersonForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const personName = document.getElementById('personNameInput').value.trim();
            const editingId = document.getElementById('editingPersonId').value;
            const isDone = document.getElementById('personIsDoneInput').value === 'true';
            const avatarFile = document.getElementById('personAvatarInput').files[0];

            if (personName === '') { personModal.style.display = 'none'; return; }

            let avatarUrl = null;
            if (avatarFile) {
                avatarUrl = await processSingleFile(avatarFile);
            }

            if (editingId) {
                updatePerson(editingId, { name: personName, avatarUrl });
            } else {
                addPerson(personName, avatarUrl, isDone);
            }

            renderBoard();

            if (!editingId && currentView === 'kanban') {
                const grid = document.getElementById('peopleGrid');
                grid.scrollLeft = grid.scrollWidth;
            }

            personModal.style.display = 'none';
        });

        document.getElementById('cardCoverInput').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const dataUrl = await processSingleFile(file);
            const serverUrl = await uploadFileToServer(file.name, dataUrl);
            renderCoverPreview(serverUrl || dataUrl);
        });

        document.getElementById('cardDesc').addEventListener('input', updateChecklistLineNumbers);
        document.getElementById('cardDesc').addEventListener('scroll', (e) => {
            document.getElementById('cardDescLineNumbers').scrollTop = e.target.scrollTop;
        });

        // A cor do post-it segue a prioridade (o campo de cor fica escondido)
        document.getElementById('cardPriority').addEventListener('change', (e) => {
            document.getElementById('cardColor').value = corDaPrioridade(e.target.value);
        });
        document.getElementById('targetPersonSelect').addEventListener('change', preencherPosicaoDoFormulario);
        document.getElementById('cardPosicaoSelect').addEventListener('change', () => { posicaoEscolhidaNoFormulario = true; });
        document.getElementById('cardPosicaoVerLista').addEventListener('click', () => {
            const sel = document.getElementById('cardPosicaoSelect');
            abrirListaDePosicao({
                titulo: document.getElementById('cardTitle').value.trim(),
                personId: document.getElementById('targetPersonSelect').value,
                inicial: parseInt(sel.value, 10),
                aoSalvar: (escolhida) => {
                    sel.value = String(escolhida);
                    posicaoEscolhidaNoFormulario = true;
                }
            });
        });

        // Salvar com anexo demora (envia os arquivos antes): um 2º clique/Enter
        // nesse meio tempo rodava o salvamento de novo e anexava tudo em dobro.
        let salvandoTarefa = false;
        document.getElementById('newCardForm').addEventListener('submit', (e) => {
            e.preventDefault();
            if (salvandoTarefa) return;
            salvandoTarefa = true;
            const botaoSalvar = document.getElementById('cardFormSubmitBtn');
            if (botaoSalvar) botaoSalvar.disabled = true;
            salvarFormularioDaTarefa().finally(() => {
                salvandoTarefa = false;
                if (botaoSalvar) botaoSalvar.disabled = false;
            });
        });
        const salvarFormularioDaTarefa = async () => {
            const editingId = document.getElementById('editingCardId').value;
            const targetPersonId = document.getElementById('targetPersonSelect').value;
            const title = document.getElementById('cardTitle').value;
            const desc = document.getElementById('cardDesc').value;
            const priority = document.getElementById('cardPriority').value;
            const color = corDaPrioridade(priority);
            const dueDate = document.getElementById('cardDueDate').value;
            const startDate = document.getElementById('cardStartDate').value;
            const resumo = document.getElementById('cardResumo').value.trim();
            const fileInput = document.getElementById('cardAttachments');

            const newAttachments = await processFiles(fileInput.files);
            const lines = desc.split('\n').map(l => l.trim()).filter(l => l !== '');
            const customValues = readCustomFieldValues();
            const labelIds = readSelectedLabelIds();
            const departamentos = readSelectedDeptos();
            const assignees = readSelectedPessoasTag(editingId);
            const stickerId = selectedStickerId;
            const coverImage = selectedCoverImage;

            // Criar tarefa exige a data de início; o término é cobrado ao ir
            // pra "Fazendo" (a edição dessas datas é só do Admin)
            if (!editingId) {
                if (!startDate && !ehColunaRadar(targetPersonId)) {
                    showToast('Para criar a tarefa, preencha a data de início.', 'error');
                    return;
                }
                if (startDate && dueDate && dueDate < startDate) {
                    showToast('O término não pode ser antes do início.', 'error');
                    return;
                }
            }

            // Tarefa em "Fazendo" não pode ficar sem início e término
            if (editingId) {
                const cardEditado = state.cards.find(c => c.id === editingId);
                if (cardEditado && (cardEditado.status || 'todo') === 'todo' && !ehColunaRadar(targetPersonId) && (!startDate || !dueDate)) {
                    showToast('Tarefa em "Fazendo" precisa de data de início e de término.', 'error');
                    return;
                }
            }

            if (editingId) {
                await updateCard(editingId, { personId: targetPersonId, title, lines, color, priority, dueDate, newAttachments, customValues, labelIds, stickerId, coverImage, startDate, resumo, departamentos, assignees });
            } else {
                const novoCardId = await addCard({ personId: targetPersonId, title, lines, color, priority, dueDate, author: userData.name, attachments: newAttachments, customValues, labelIds, stickerId, coverImage, startDate, resumo, departamentos, assignees });
                if (criandoParaReuniao && novoCardId) marcarReuniao(novoCardId, criandoParaReuniao);
                // Posição no "A Fazer": a escolhida no formulário, ou pergunta no popup depois
                else if (novoCardId) {
                    const novo = state.cards.find(c => c.id === novoCardId);
                    const posSel = document.getElementById('cardPosicaoSelect');
                    const posicao = posSel ? parseInt(posSel.value, 10) : 0;
                    const ultima = posSel ? posSel.options.length : 0;
                    if (posicaoEscolhidaNoFormulario) {
                        if (novo && posicao && posicao < ultima) colocarNaPosicao(novo, posicao);
                    } else {
                        perguntarPosicaoAposSalvar = novoCardId;
                    }
                }
                criandoParaReuniao = null;
            }

            // Salvou de verdade: o rascunho não serve mais pra nada
            descartarRascunhoDaTarefa(editingId);

            if (voltarParaReunioes()) { location.href = urlDeReunioes(); return; }

            renderBoard();
            document.getElementById('newCardForm').reset();
            limparAnexosPendentes(); // salvou: o que estava na fila já virou anexo
            renderCoverPreview(null);
            cardModal.style.display = 'none';

            if (perguntarPosicaoAposSalvar) {
                const id = perguntarPosicaoAposSalvar;
                perguntarPosicaoAposSalvar = null;
                abrirEscolhaDePosicao(id);
            }
        };

        document.getElementById('addCommentBtn').addEventListener('click', () => {
            const editingId = document.getElementById('editingCardId').value;
            const input = document.getElementById('newCommentInput');
            const text = input.value.trim();
            if (!editingId || text === '') return;

            addComment(editingId, userData.name, text);
            input.value = '';
            renderCommentsList(editingId);
        });

        // Modal de Visualização Grande
        const viewCardModal = document.getElementById('viewCardModal');

        document.getElementById('closeViewModalBtn').addEventListener('click', () => {
            viewCardModal.style.display = 'none';
            if (voltarParaReunioes()) location.href = urlDeReunioes();
        });

        // De propósito NÃO fecha ao clicar fora do post-it: só o X fecha
        // (clicar fora sem querer fechava o post-it e os painéis de resumo e e-mail).

        setupPaineisFlutuantes();

        const viewMoveBtnEl = document.getElementById('viewMoveBtn');
        if (viewMoveBtnEl) viewMoveBtnEl.addEventListener('click', moverPeloPostItAberto);

        document.getElementById('viewEditBtn').addEventListener('click', () => {
            const cardId = viewCardModal.dataset.cardId;
            viewCardModal.style.display = 'none';
            openCardModalForEdit(cardId);
        });

        document.getElementById('viewAddCommentBtn').addEventListener('click', () => {
            const cardId = viewCardModal.dataset.cardId;
            const input = document.getElementById('viewNewCommentInput');
            const text = input.value.trim();
            if (!cardId || text === '') return;

            addComment(cardId, userData.name, text);
            input.value = '';
            renderViewCommentsList(cardId);
        });

        document.getElementById('searchInput').addEventListener('input', renderBoard);
        document.getElementById('filterPriority').addEventListener('change', renderBoard);
        document.getElementById('filterAssignee').addEventListener('change', renderBoard);
        document.getElementById('sortOrderSelect').addEventListener('change', (e) => {
            currentSortOrder = e.target.value;
            renderBoard();
        });
        document.getElementById('filterOverdue').addEventListener('change', renderBoard);
        document.getElementById('filterStarred').addEventListener('change', renderBoard);
        document.getElementById('clearFiltersBtn').addEventListener('click', () => {
            document.getElementById('searchInput').value = '';
            document.getElementById('filterPriority').value = '';
            document.getElementById('filterAssignee').value = '';
            document.getElementById('filterOverdue').checked = false;
            document.getElementById('filterStarred').checked = false;
            document.getElementById('sortOrderSelect').value = '';
            currentSortOrder = '';
            renderBoard();
        });

        // Botões de minimizar as duas barras de cima (Ações e Busca/Filtros).
        // A escolha fica lembrada por navegador — quem trabalha em notebook
        // minimiza uma vez e o quadro abre assim nas próximas.
        ligarRascunhoAutomatico();
        ligarColarImagensNaTarefa();
        ligarBarraMinimizavel('toggleFiltersBtn', 'toggleFiltersIcon', 'filterBarContent', 'mse_filters_hidden');
        ligarBarraMinimizavel('toggleActionsBtn', 'toggleActionsIcon', 'boardActionsContent', 'mse_actions_hidden');
    }
});

// Liga um par "botão ▲/▼ + seção" pra minimizar/expandir, guardando a
// escolha no localStorage. Serve as duas barras do topo do quadro (Ações e
// Busca/Filtros) — a lógica era a mesma nas duas, então virou uma função só.
function ligarBarraMinimizavel(btnId, iconId, secaoId, chaveStorage) {
    const btn = document.getElementById(btnId);
    const icon = document.getElementById(iconId);
    const secao = document.getElementById(secaoId);
    if (!btn || !icon || !secao) return;

    // Estado inicial: expandido por padrão; minimizado se foi assim na última vez
    if (localStorage.getItem(chaveStorage) === 'true') {
        secao.classList.add('filters-hidden');
        icon.textContent = '▼';
    }

    btn.addEventListener('click', () => {
        const minimizada = secao.classList.toggle('filters-hidden');
        icon.textContent = minimizada ? '▼' : '▲';
        try {
            localStorage.setItem(chaveStorage, minimizada ? 'true' : 'false');
        } catch (err) {
            // Sem localStorage (janela privada, etc): o minimizar segue
            // funcionando, só não é lembrado no próximo acesso.
            console.warn('Não foi possível lembrar o estado da barra:', err);
        }
    });
}

// ==========================================
// ESTADO E PERSISTÊNCIA (localStorage)
// ==========================================

const STORAGE_KEY = 'mse_board_state';
let state = { people: [], cards: [] };
let personIdCounter = 0;
let cardIdCounter = 0;

// Gera um ID praticamente impossível de colidir, mesmo com várias pessoas
// criando post-its/colunas ao mesmo tempo em navegadores diferentes.
// (Antes usava um contador local por navegador — dois usuários criando algo
// no mesmo instante podiam gerar o MESMO id, e o segundo a chegar no servidor
// sobrescrevia o primeiro sem avisar ninguém.)
function generateUniqueId(prefix) {
    const random = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now()}_${random}`;
}

// ==========================================
// ATUALIZAÇÃO AUTOMÁTICA (mantém o quadro sincronizado com outras pessoas)
// ==========================================

let autoRefreshTimer = null;
let isAutoRefreshing = false;

function isAnyModalOpen() {
    return [...document.querySelectorAll('.modal')].some(m => m.style.display === 'flex');
}

function startAutoRefresh() {
    if (autoRefreshTimer) clearInterval(autoRefreshTimer);
    autoRefreshTimer = setInterval(refreshBoardFromServer, 6000);
}

async function refreshBoardFromServer() {
    // Não atualiza se tiver algum modal aberto (pra não atrapalhar quem tá digitando)
    // nem se estiver arrastando um post-it, nem se já tiver uma atualização rolando.
    if (isAnyModalOpen() || isAutoRefreshing) return;

    isAutoRefreshing = true;
    try {
        // Antes de buscar a versão do servidor, tenta salvar/excluir de novo
        // qualquer post-it ou pessoa/coluna que tenha falhado antes (rede caiu,
        // servidor lento, etc).
        retryPendingCardSaves();
        retryPendingCardDeletes();
        retryPendingPersonSaves();
        retryPendingPersonDeletes();

        const [freshPeopleRaw, freshCards, freshBlob] = await Promise.all([
            fetchPeopleFromServer(),
            fetchCardsFromServer(),
            fetchBoardStateFromServer()
        ]);

        if (freshPeopleRaw === null || freshCards === null) return; // servidor fora do ar — tenta de novo no próximo ciclo

        // Mesma proteção de post-its, agora pras pessoas/colunas: mantém a versão
        // local se tiver um salvamento pendente, e nunca deixa uma coluna excluída
        // reaparecer sozinha se a exclusão ainda não foi confirmada.
        const freshPeople = freshPeopleRaw
            .filter(fp => !pendingPersonDeletes.has(fp.id))
            .map(fp => {
                if (pendingPersonSaves.has(fp.id)) {
                    const localVersion = state.people.find(p => p.id === fp.id);
                    return localVersion || fp;
                }
                return fp;
            });
        state.people.forEach(p => {
            if (pendingPersonSaves.has(p.id) && !freshPeople.some(fp => fp.id === p.id)) {
                freshPeople.push(p); // coluna criada localmente, ainda não confirmada no servidor
            }
        });

        // Post-its com salvamento pendente/falho: mantém a versão local em vez da
        // que veio do servidor, pra não perder uma mudança que ainda não foi
        // confirmada como salva (ex: acabou de criar e a rede caiu na hora do save).
        // Post-its com exclusão pendente: nunca deixa reaparecer, mesmo que o
        // servidor ainda devolva ele (exclusão que falhou não "ressuscita" sozinha).
        const mergedCards = freshCards
            .filter(fc => !pendingCardDeletes.has(fc.id))
            .map(fc => {
                if (pendingCardSaves.has(fc.id)) {
                    const localVersion = state.cards.find(c => c.id === fc.id);
                    return localVersion || fc;
                }
                return fc;
            });
        state.cards.forEach(c => {
            if (pendingCardSaves.has(c.id) && !mergedCards.some(mc => mc.id === c.id)) {
                mergedCards.push(c); // post-it criado localmente, ainda não confirmado no servidor
            }
        });

        if (freshBlob && freshBlob.responsaveisColunas && typeof freshBlob.responsaveisColunas === 'object') {
            state.responsaveisColunas = freshBlob.responsaveisColunas;
        }

        const changed =
            JSON.stringify(freshPeople) !== JSON.stringify(state.people) ||
            JSON.stringify(mergedCards) !== JSON.stringify(state.cards);

        if (changed) {
            const oldSuggestionIds = new Set(state.cards.filter(c => c.personId === 'suggestions').map(c => c.id));
            const newSuggestionCards = mergedCards.filter(c => c.personId === 'suggestions' && !oldSuggestionIds.has(c.id));
            const cardsDaMiaNovos = cardsDaMiaQueChegaram(state.cards, mergedCards);

            state.people = freshPeople;
            state.cards = mergedCards;
            personIdCounter = state.people.reduce((max, p) => Math.max(max, parseInt((p.id.split('_')[1])) || 0), 0);
            cardIdCounter = state.cards.reduce((max, c) => Math.max(max, parseInt((c.id.split('_')[1])) || 0), 0);
            renderBoard();
            updateDueAlertsBadge();

            if (newSuggestionCards.length > 0) {
                showToast(`<i class="fa-solid fa-lightbulb"></i> ${newSuggestionCards.length} nova(s) sugestão(ões) de melhoria recebida(s)!`, 'success');
            }
            if (cardsDaMiaNovos.length > 0) mostrarPopupDeCardDaMia(cardsDaMiaNovos);
        }

        if (freshBlob && Array.isArray(freshBlob.messages)) {
            checkForNewChatMessages(freshBlob.messages);
            state.messages = freshBlob.messages;
        }
        if (freshBlob && Array.isArray(freshBlob.mentions)) {
            checkForNewMentions(freshBlob.mentions);
            state.mentions = freshBlob.mentions;
        }
        if (freshBlob && Array.isArray(freshBlob.dashboardForaPessoas)) {
            state.dashboardForaPessoas = freshBlob.dashboardForaPessoas;
        }
        if (freshBlob && Array.isArray(freshBlob.privateComments)) {
            checkForNewPrivateComments(freshBlob.privateComments);
            state.privateComments = freshBlob.privateComments;
            updatePrivateNotesBadge();
        }
    } catch (err) {
        console.error('Falha na atualização automática:', err);
    } finally {
        isAutoRefreshing = false;
    }
}

let knownMessageIds = null;
let knownMentionIds = null;

function checkForNewMentions(freshMentions) {
    if (knownMentionIds === null) {
        knownMentionIds = new Set(freshMentions.map(m => m.id));
        return;
    }

    const newOnes = freshMentions.filter(m => !knownMentionIds.has(m.id));
    knownMentionIds = new Set(freshMentions.map(m => m.id));

    const relevant = newOnes.filter(m => m.mentionedUser === currentUserName);
    relevant.forEach(m => {
        showToast(`<i class="fa-solid fa-comment"></i> ${deriveNameFromEmail(m.byUser)} mencionou você em "${m.cardTitle}"`, 'success');
    });
}

function checkForNewChatMessages(freshMessages) {
    if (knownMessageIds === null) {
        // Primeira vez que vemos as mensagens nesta sessão — só memoriza, não notifica retroativamente
        knownMessageIds = new Set(freshMessages.map(m => m.id));
        return;
    }

    const newOnes = freshMessages.filter(m => !knownMessageIds.has(m.id));
    knownMessageIds = new Set(freshMessages.map(m => m.id));

    const relevant = newOnes.filter(m =>
        m.from !== currentUserName && (!m.to || m.to === currentUserName)
    );

    if (relevant.length === 0) return;

    const chatPanelOpen = document.getElementById('chatPanel').style.display === 'flex';
    if (!chatPanelOpen) {
        document.getElementById('chatUnreadBadge').style.display = 'inline-block';
    }

    if (relevant.length === 1) {
        const m = relevant[0];
        const preview = m.text ? `"${m.text.slice(0, 60)}${m.text.length > 60 ? '…' : ''}"` : `enviou um arquivo <i class="fa-solid fa-paperclip"></i>`;
        showToast(`<i class="fa-solid fa-comment"></i> Nova mensagem de ${deriveNameFromEmail(m.from)}: ${preview}`, 'success');
    } else {
        showToast(`<i class="fa-solid fa-comment"></i> ${relevant.length} novas mensagens no chat`, 'success');
    }

    if (chatPanelOpen) renderChatMessages();
}

// Quadro carregado só em parte (servidor fora do ar ou no meio de uma
// atualização). Enquanto estiver true, o board_state NÃO é gravado no
// servidor: o save_state.php substitui o blob inteiro, e gravar um estado
// incompleto apagava etiquetas, modelos, campos, chat, lixeira e auditoria.
let carregamentoIncompleto = false;

// Busca blob + pessoas + post-its. Devolve null se QUALQUER parte falhar —
// meio quadro não serve (era isso que fazia o quadro "recomeçar do zero").
async function carregarQuadroDoServidor() {
    const blob = await fetchBoardStateFromServer();
    if (blob === null) return null;
    // Pessoas e post-its moram em tabelas próprias, não no blob
    const [peopleFromServer, cardsFromServer] = await Promise.all([
        fetchPeopleFromServer(),
        fetchCardsFromServer()
    ]);
    if (!Array.isArray(peopleFromServer) || !Array.isArray(cardsFromServer)) return null;
    const quadro = (blob && typeof blob === 'object' && !Array.isArray(blob)) ? blob : {};
    quadro.people = peopleFromServer;
    quadro.cards = cardsFromServer;
    return quadro;
}

// Com o carregamento incompleto, tenta de novo a cada 10s e recarrega a
// página quando o servidor responder por inteiro — assim ninguém fica
// trabalhando em cima de uma cópia velha.
let aguardandoServidor = false;
function aguardarServidorERecarregar() {
    if (aguardandoServidor) return;
    aguardandoServidor = true;
    const tentar = async () => {
        const quadro = await carregarQuadroDoServidor();
        if (quadro && pendingCardSaves.size === 0) {
            location.reload();
            return;
        }
        setTimeout(tentar, 10000);
    };
    setTimeout(tentar, 10000);
}

async function loadState() {
    // Durante uma atualização do site os arquivos PHP são trocados e algum
    // endpoint pode falhar por alguns segundos — por isso tenta 3 vezes
    // antes de desistir.
    let parsed = null;
    for (let tentativa = 1; tentativa <= 3 && !parsed; tentativa++) {
        parsed = await carregarQuadroDoServidor();
        if (!parsed && tentativa < 3) await new Promise(r => setTimeout(r, 1500 * tentativa));
    }

    carregamentoIncompleto = !parsed;
    if (carregamentoIncompleto) {
        // Mostra a última cópia DESTE quadro salva neste navegador (ou um
        // quadro vazio). Nunca cria dados de exemplo e nunca grava o
        // board_state por cima do que está no servidor.
        let local = null;
        try { local = JSON.parse(localStorage.getItem(`${STORAGE_KEY}_${CURRENT_DEPARTMENT}`) || 'null'); } catch (e) { local = null; }
        parsed = (local && Array.isArray(local.people) && Array.isArray(local.cards)) ? local : { people: [], cards: [] };
        showToast('Não foi possível carregar o quadro do servidor. Mostrando a última cópia deste navegador — a página recarrega sozinha quando o servidor voltar.');
        aguardarServidorERecarregar();
    }

    if (parsed && Array.isArray(parsed.people) && Array.isArray(parsed.cards)) {
        state = parsed;
        personIdCounter = state.people.reduce((max, p) => Math.max(max, parseInt((p.id.split('_')[1])) || 0), 0);
        cardIdCounter = state.cards.reduce((max, c) => Math.max(max, parseInt((c.id.split('_')[1])) || 0), 0);

        // Migração: novas estruturas (membros, campos personalizados, automação, auditoria)
        if (!state.members) state.members = {};
        if (!state.customFields) state.customFields = [];
        if (!state.settings) state.settings = { autoMoveOnComplete: false };
        if (!state.auditLog) state.auditLog = [];
        if (!state.messages) state.messages = [];
        if (!state.knownUsers) state.knownUsers = [];
        if (!state.trash) state.trash = [];
        if (!state.templates) state.templates = [];
        if (!state.labels) state.labels = [];
        // Etiqueta MIA: só na Programação, criada uma vez (se apagarem pelo menu Etiquetas, não volta)
        if (CURRENT_DEPARTMENT === 'programacao') {
            if (!state.etiquetaMiaCriada) {
                if (!state.labels.some(l => l.name === 'MIA')) state.labels.push({ id: 'label_mia', name: 'MIA', color: '#7c3aed' });
                state.etiquetaMiaCriada = true;
            }
        } else {
            state.labels = state.labels.filter(l => l.id !== 'label_mia');
        }
        if (!state.pendingApprovals) state.pendingApprovals = [];
        if (!state.customAvatars) state.customAvatars = {};
        if (!state.passwordResetRequests) state.passwordResetRequests = [];
        if (!state.privateComments) state.privateComments = [];
        if (!state.mentions) state.mentions = [];
        if (!state.errorLog) state.errorLog = [];
        state.cards.forEach(c => { if (!c.labelIds) c.labelIds = []; if (c.starred === undefined) c.starred = false; if (c.stickerId === undefined) c.stickerId = null; if (c.coverImage === undefined) c.coverImage = null; if (c.completedAt === undefined) c.completedAt = null; if (c.startDate === undefined) c.startDate = null; if (c.observacao === undefined) c.observacao = ''; if (c.resumo === undefined) c.resumo = ''; });
        if (currentUserName && !state.knownUsers.includes(currentUserName)) state.knownUsers.push(currentUserName);

        // Migração: cartões antigos ganham a raia "Fazendo" por padrão.
        // "Em Espera" não existe mais — quem estava lá volta pra "Fazendo".
        state.cards.forEach(c => {
            if (!c.status || c.status === 'waiting') c.status = 'todo';
        });

        // Programação: acerta uma vez os itens de reunião que estavam fora de
        // sincronia com o quadro (vale a raia do quadro)
        if (SINCRONIZA_REUNIAO_COM_QUADRO && !carregamentoIncompleto && !state.reuniaoSincronizada) {
            state.cards.filter(c => c.reuniao && statusDaReuniao(c) !== reuniaoPelaRaia(c)).forEach(c => {
                c.reuniaoStatus = reuniaoPelaRaia(c);
                persistCard(c);
            });
            state.reuniaoSincronizada = true;
        }

        // Programação: uma vez só, deixa nos indicadores (dashboards e
        // estatísticas) apenas estas colunas — as outras ficam com a chave
        // "Dashboard" desligada. O quadro/backlog não muda, e a chave de cada
        // coluna continua funcionando depois pra ajustar à mão.
        if (CURRENT_DEPARTMENT === 'programacao' && !carregamentoIncompleto && !state.indicadoresSoEquipeAplicado
            && (state.people || []).length > 0 && getMemberRole(currentUserName) !== 'Observador') {
            const ficam = ['damasio', 'mansano', 'vinicius', 'yudi', 'radar'];
            const semAcento = n => (n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
            const fica = p => ficam.some(nome => semAcento(p.name).includes(nome));
            if (state.people.some(fica)) {
                state.dashboardForaPessoas = state.people.filter(p => !p.isDone && !fica(p)).map(p => p.id);
                state.indicadoresSoEquipeAplicado = true;
                setTimeout(() => logAudit('Indicadores da Programação: ficaram só Damasio, Matheus Mansano, Vinicius, Yudi e Radar'), 0);
            }
        }

        isObserver = getMemberRole(currentUserName) === 'Observador';
        saveState();
    }
}

function saveState() {
    // Cópia local, usada só como reserva se o servidor cair
    try {
        localStorage.setItem(`${STORAGE_KEY}_${CURRENT_DEPARTMENT}`, JSON.stringify(state));
    } catch (err) {
        console.error('Falha ao salvar a cópia local:', err);
    }

    // Envia para o servidor (MySQL) em segundo plano, sem travar a interface
    saveBoardStateToServer(state).then(ok => {
        if (!ok) {
            if (!state.errorLog) state.errorLog = [];
            state.errorLog.unshift({
                ts: Date.now(),
                message: 'Falha ao salvar no servidor MySQL',
                howToFix: 'Verifique se o Apache e o MySQL estão ligados no XAMPP e se o backend está no endereço configurado em API_BASE (script.js).'
            });
            if (state.errorLog.length > 100) state.errorLog.length = 100;
            updateErrorLogBadge();
        }
    });
}

// ==========================================
// CHAT / MENSAGENS PRIVADAS
// ==========================================

const MIA_AI_ID = 'mia_ai';

function getKnownUsers() {
    return (state.knownUsers || []).filter(name => name !== currentUserName && name !== BOOTSTRAP_ADMIN_EMAIL);
}

function sendMessage(text, to, attachment) {
    if (!state.messages) state.messages = [];
    state.messages.push({
        id: `msg_${Date.now()}`,
        from: currentUserName,
        to: to || null,
        text,
        attachment: attachment || null,
        ts: Date.now()
    });
    saveState();
}

// Manda a mensagem pra Mia de verdade (agente do GPT Maker, via API oficial)
// e adiciona a resposta dela na conversa quando chegar. O GPT Maker guarda o
// histórico da conversa sozinho (por contextId = e-mail do colaborador) e já
// dispara a criação da tarefa automaticamente quando a intenção rodar.
async function sendToMiaAI(userText) {
    try {
        const res = await apiFetch(`${API_BASE}/mia_chat.php`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message: userText,
                author: currentUserName,
                authorName: deriveNameFromEmail(currentUserName),
                chatPicture: getAvatarUrl(currentUserName, 100)
            })
        });
        const data = await res.json();

        if (!data || !data.success) {
            showToast((data && data.error) ? data.error : 'A Mia não conseguiu responder agora.', 'error');
            return;
        }

        if (!state.messages) state.messages = [];
        state.messages.push({
            id: `msg_${Date.now()}_mia`,
            from: MIA_AI_ID,
            to: currentUserName,
            text: data.reply,
            attachment: null,
            ts: Date.now()
        });
        saveState();
        renderChatMessages();
    } catch (err) {
        console.error('Falha ao falar com a Mia:', err);
        showToast('Não foi possível falar com a Mia agora. Verifique sua internet.', 'error');
    }
}

function getConversation(withUser) {
    const messages = state.messages || [];
    if (!withUser) {
        return messages.filter(m => !m.to);
    }
    return messages.filter(m =>
        (m.from === currentUserName && m.to === withUser) ||
        (m.from === withUser && m.to === currentUserName)
    );
}

function renderChatChannelOptions() {
    const select = document.getElementById('chatChannelSelect');
    const previousValue = select.value;
    select.innerHTML = `<option value="">Geral (todos)</option><option value="${MIA_AI_ID}">Mia (Sugestões)</option>`;

    getKnownUsers().forEach(name => {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        select.appendChild(option);
    });

    if ([...select.options].some(o => o.value === previousValue)) {
        select.value = previousValue;
    }
}

function renderChatMessages() {
    const select = document.getElementById('chatChannelSelect');
    const channel = select.value || null;
    const messages = getConversation(channel);
    const container = document.getElementById('chatMessages');

    if (messages.length === 0) {
        container.innerHTML = '<p style="color:var(--text-muted); font-size:0.82rem; text-align:center; margin-top:1rem;">Nenhuma mensagem ainda.</p>';
        return;
    }

    container.innerHTML = messages.map(m => {
        const mine = m.from === currentUserName;
        const time = new Date(m.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

        let attachmentHtml = '';
        if (m.attachment) {
            if (m.attachment.isImage) {
                attachmentHtml = `<a href="${m.attachment.url}" target="_blank"><img src="${m.attachment.url}" class="chat-attachment-img" alt="${escapeHtml(m.attachment.name)}"></a>`;
            } else {
                attachmentHtml = `<a href="${m.attachment.url}" target="_blank" class="chat-attachment-file"><i class="fa-solid fa-paperclip"></i> ${escapeHtml(m.attachment.name)}</a>`;
            }
        }

        return `
            <div class="chat-bubble ${mine ? 'chat-bubble-mine' : 'chat-bubble-theirs'}">
                ${!mine && !channel ? `<div class="chat-bubble-meta">${escapeHtml(m.from)}</div>` : ''}
                ${m.text ? `<div>${escapeHtml(m.text)}</div>` : ''}
                ${attachmentHtml}
                <div class="chat-bubble-meta" style="margin-top:0.15rem; margin-bottom:0;">${time}</div>
            </div>
        `;
    }).join('');

    container.scrollTop = container.scrollHeight;
}

// ==========================================
// REUNIÕES (aba do quadro)
// ==========================================
// Página própria (reunioes.html) de acompanhamento das pendências de reunião, no formato de quatro
// colunas: Pendente, Backlog, Em Andamento e Concluído. Cada item é uma
// tarefa NORMAL do quadro marcada como "reunião" (card.reuniao) e com um
// status só da reunião (card.reuniaoStatus) — mexer no status aqui não muda a
// raia da tarefa no quadro. Na Programação os dois andam juntos (ver
// SINCRONIZA_REUNIAO_COM_QUADRO): A Fazer = Pendente, Fazendo/Em Teste/Pausado
// = Em Andamento, Concluída = Concluído.
//
//  - "+ Novo item" abre a mesma tela de criar tarefa do quadro; a tarefa
//    nasce no backlog do quadro e já entra nesta aba, na coluna escolhida.
//  - O botão de pessoas em cada tarefa do quadro manda ela pra esta aba
//    (entra como Pendente); clicar de novo tira.
//  - Tirar das reuniões NÃO apaga a tarefa.

const REUNIAO_COLUNAS = [
    { key: 'pendente', label: 'Pendente', cor: '#d23b3b' },
    { key: 'andamento', label: 'Em Andamento', cor: '#2563eb' },
    { key: 'concluido', label: 'Concluído', cor: '#1f9d57' }
];

// Departamentos que podem ser marcados num item de reunião. Aparecem também
// no post-it do quadro (backlog) e no post-it aberto.
const DEPARTAMENTOS_REUNIAO = [
    'ADMCT', 'ADMINISTRATIVO', 'AFASTADOS', 'ALMOXARIFADO', 'CERTIFICAÇÕES', 'COMERCIAL',
    'CONTRATOS', 'DEPTO. PESSOAL', 'DTE', 'ESCOPO E CUSTOS', 'FINANCEIRO', 'FISCAL',
    'GARANTIA', 'GESTÃO DE MATERIAIS', 'HSE', 'JURÍDICO', 'LMS',
    'LOGÍSTICA', 'MANUTENÇÃO -SEDE', 'MARKETING', 'ORÇAMENTOS', 'P&D', 'PLANEJAMENTO',
    'PROGRAMAÇÃO', 'PROJETOS', 'QUALIDADE', 'RH', 'STI', 'SUPRIMENTOS', 'T.I'
];

let reunioesFiltroDepto = '';        // '' = Todos
let reunioesFiltroAtribuido = '';    // '' = Todos | '__sem__' = sem atribuição | nome de quem está atribuído
let reunioesEditando = null;         // id do card em edição completa na aba Reuniões
let reunioesDeptoAberto = null;      // id do card com o seletor de departamentos aberto

// Bolinhas de departamento mostradas no post-it do quadro
function deptosDoCardHtml(card) {
    const lista = card.departamentos || [];
    if (lista.length === 0) return '';
    return `<div class="postit-deptos">${lista.map(d => `<span class="depto-tag">${escapeHtml(d)}</span>`).join('')}</div>`;
}

// Grade de departamentos pra marcar/desmarcar
function gradeDeDepartamentosHtml(selecionados) {
    return `<div class="depto-grid">${DEPARTAMENTOS_REUNIAO.map(d =>
        `<button type="button" class="depto-chip${selecionados.includes(d) ? ' is-on' : ''}" data-depto="${escapeHtml(d)}">${escapeHtml(d)}</button>`
    ).join('')}</div>`;
}

let reunioesFiltroPessoa = '';
let criandoParaReuniao = null;   // status da coluna onde clicaram em "+ Novo item"

function statusDaReuniao(card) {
    return REUNIAO_COLUNAS.some(c => c.key === card.reuniaoStatus) ? card.reuniaoStatus : 'pendente';
}

function cardsDeReuniao() {
    return (state.cards || []).filter(c => c.reuniao && !c.archived && c.personId !== 'suggestions');
}

function proximoNumeroDeReuniao() {
    return (state.cards || []).reduce((max, c) => Math.max(max, c.reuniaoNum || 0), 0) + 1;
}

// Programação: status da reunião e raia do quadro andam juntos
const SINCRONIZA_REUNIAO_COM_QUADRO = CURRENT_DEPARTMENT === 'programacao';
const RAIA_PELA_REUNIAO = { pendente: 'afazer', andamento: 'todo', concluido: 'done' };

function reuniaoPelaRaia(card) {
    const pessoa = (state.people || []).find(p => p.id === card.personId);
    const raia = card.status || 'todo';
    if ((pessoa && pessoa.isDone) || raia === 'done') return 'concluido';
    if (raia === 'afazer') return 'pendente';
    return 'andamento';
}

// Muda o status na aba Reuniões e, na Programação, leva a tarefa pra raia
// correspondente do quadro (ir pra Fazendo sem datas pede as datas antes).
function mudarStatusDaReuniao(card, novo, aoTerminar) {
    const label = REUNIAO_COLUNAS.find(c => c.key === novo).label;
    const moverNoQuadro = SINCRONIZA_REUNIAO_COM_QUADRO && reuniaoPelaRaia(card) !== novo;
    const aplicar = () => {
        card.reuniaoStatus = novo;
        if (moverNoQuadro) moveCard(card.id, card.personId, RAIA_PELA_REUNIAO[novo]);
        persistCard(card);
        setTimeout(() => logAudit(`Reuniões: "${card.title}" foi para ${label}${moverNoQuadro ? ' (quadro acompanhou)' : ''}`), 0);
        if (aoTerminar) aoTerminar();
    };
    if (moverNoQuadro && exigeDatasParaFazendo(card, RAIA_PELA_REUNIAO[novo], card.personId)) {
        if (aoTerminar) aoTerminar(); // volta a tela pro status atual enquanto pede as datas
        pedirDatasParaFazendo(card, aplicar);
        return;
    }
    aplicar();
}

function marcarReuniao(cardId, status) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card) return;
    card.reuniao = true;
    if (!card.reuniaoNum) card.reuniaoNum = proximoNumeroDeReuniao();
    if (SINCRONIZA_REUNIAO_COM_QUADRO) {
        card.reuniaoStatus = reuniaoPelaRaia(card);
        persistCard(card);
        if (status && status !== card.reuniaoStatus) mudarStatusDaReuniao(card, status, () => { if (typeof redesenharReunioes === 'function') redesenharReunioes(); });
        return;
    }
    card.reuniaoStatus = status || 'pendente';
    persistCard(card);
}

// Liga/desliga o item nas Reuniões. O que o usuário vê (botão, mensagem)
// acontece na hora; gravar no servidor e registrar no histórico ficam pra
// depois, em segundo plano — antes o quadro inteiro era redesenhado e o
// estado todo regravado antes de qualquer resposta na tela.
function aplicarReuniao(card, ligar) {
    card.reuniao = ligar;
    if (ligar) {
        card.reuniaoStatus = SINCRONIZA_REUNIAO_COM_QUADRO ? reuniaoPelaRaia(card) : 'pendente';
        if (!card.reuniaoNum) card.reuniaoNum = proximoNumeroDeReuniao();
    }
    persistCard(card);
    setTimeout(() => logAudit(ligar
        ? `Enviou a tarefa "${card.title}" para Reuniões`
        : `Tirou a tarefa "${card.title}" de Reuniões`), 0);
}

// Atualiza na hora todos os botões desta tarefa que estiverem na tela
// (o do post-it e o do post-it aberto)
function pintarBotoesDeReuniao(card) {
    document.querySelectorAll('[data-reuniao-card]').forEach(btn => {
        if (btn.dataset.reuniaoCard !== card.id) return;
        btn.classList.toggle('is-on', !!card.reuniao);
        btn.title = card.reuniao ? 'Tirar das Reuniões' : 'Enviar para Reuniões';
    });
}

function enviarParaReunioes(cardId) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card || isObserver) return;
    aplicarReuniao(card, true);
    pintarBotoesDeReuniao(card);
    showToast(`"${card.title}" foi adicionada às Reuniões.`, 'success');
    if (document.body.dataset.standaloneReunioes) redesenharReunioes();
}

function tirarDasReunioes(cardId) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card || isObserver) return;
    aplicarReuniao(card, false);
    pintarBotoesDeReuniao(card);
    showToast(`"${card.title}" foi retirada das Reuniões.`, 'success');
    if (document.body.dataset.standaloneReunioes) redesenharReunioes();
}

// Botão de cada tarefa do quadro: manda pra Reuniões ou tira de lá
function alternarReuniao(cardId) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card) return;
    if (card.reuniao) tirarDasReunioes(cardId); else enviarParaReunioes(cardId);
}

// A tela de Reuniões é uma página própria (reunioes.html), fora do quadro.
function urlDeReunioes() {
    return `reunioes.html?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}`;
}

// Quem chamou pelo quadro redesenha o quadro; na página própria, a tela.
function redesenharReunioes() {
    if (document.body.dataset.standaloneReunioes) {
        renderReunioesView(document.getElementById('reuPagina'));
    } else {
        redesenharReunioes();
    }
}

// Na página de Reuniões não existem os modais do quadro: abrir uma tarefa ou
// criar um item leva ao quadro, que abre direto a tela certa e volta pra cá
// quando termina (?voltar=reunioes).
function abrirTarefaDaReuniao(cardId) {
    if (document.getElementById('viewCardModal')) { openViewModal(cardId); return; }
    location.href = `board.html?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}&tarefa=${encodeURIComponent(cardId)}&voltar=reunioes`;
}

// "+ Novo item": formulário curto no pé da coluna (título + coluna do quadro),
// igual ao das Pendências por Pessoa. A tarefa é criada no backlog do quadro
// (raia A Fazer) e já entra na aba, na coluna onde o botão foi clicado. O
// resto (resumo, checklist, prazo) continua sendo editado no quadro.
function abrirFormularioDeNovoItemDeReuniao(btn) {
    const status = btn.dataset.reuNovo;
    const colunaEl = btn.closest('.reu-coluna');
    if (!colunaEl || colunaEl.querySelector('.pend-novo-form')) return;

    const pessoas = (state.people || []).filter(p => !p.isDone && p.id !== 'suggestions');
    if (pessoas.length === 0) {
        showToast('Crie uma coluna de pessoa no quadro antes de adicionar itens.');
        return;
    }

    const form = document.createElement('div');
    form.className = 'pend-novo-form';
    form.innerHTML = `
        <input type="text" class="pend-novo-titulo" placeholder="Título da tarefa" maxlength="200">
        <select class="pend-novo-pessoa">
            ${pessoas.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === reunioesFiltroPessoa ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
        </select>
        <button type="button" class="depto-editar reu-form-deptos-btn">+ Departamentos</button>
        <div class="reu-form-deptos" style="display:none;">${gradeDeDepartamentosHtml([])}</div>
        <div class="pend-novo-datas" style="display:flex;gap:6px;">
            <label style="flex:1;font-size:0.75rem;">Início<input type="date" class="pend-novo-inicio" value="${relatorioHojeISO()}" style="width:100%;"></label>
            <label style="flex:1;font-size:0.75rem;">Término<input type="date" class="pend-novo-fim" style="width:100%;"></label>
        </div>
        <div class="pend-novo-acoes">
            <button type="button" class="pend-novo-cancelar">Cancelar</button>
            <button type="button" class="pend-novo-criar">Criar</button>
        </div>
    `;
    btn.before(form);

    const input = form.querySelector('.pend-novo-titulo');
    input.focus();

    // Departamentos escolhidos neste formulário
    const escolhidos = [];
    const deptosBtn = form.querySelector('.reu-form-deptos-btn');
    const deptosBox = form.querySelector('.reu-form-deptos');
    deptosBtn.addEventListener('click', () => {
        deptosBox.style.display = deptosBox.style.display === 'none' ? 'block' : 'none';
    });
    form.querySelectorAll('.reu-form-deptos .depto-chip').forEach(chip => {
        chip.addEventListener('click', () => {
            const nome = chip.dataset.depto;
            const i = escolhidos.indexOf(nome);
            if (i >= 0) escolhidos.splice(i, 1); else escolhidos.push(nome);
            chip.classList.toggle('is-on', i < 0);
            deptosBtn.textContent = escolhidos.length ? `Departamentos (${escolhidos.length})` : '+ Departamentos';
        });
    });

    const criar = () => {
        const titulo = input.value.trim();
        if (!titulo) { showToast('Escreva um título.'); input.focus(); return; }
        const inicioNovo = form.querySelector('.pend-novo-inicio').value;
        const fimNovo = form.querySelector('.pend-novo-fim').value;
        if (!inicioNovo && !ehColunaRadar(form.querySelector('.pend-novo-pessoa').value)) { showToast('Preencha a data de início.', 'error'); return; }
        if (inicioNovo && fimNovo && fimNovo < inicioNovo) { showToast('O término não pode ser antes do início.', 'error'); return; }

        const novoId = addCard({
            personId: form.querySelector('.pend-novo-pessoa').value,
            title: titulo,
            lines: [],
            color: 'yellow',
            priority: 'media',
            startDate: inicioNovo,
            dueDate: fimNovo,
            author: currentUserName || 'Desconhecido',
            attachments: []
        });
        if (novoId) {
            const novoCard = state.cards.find(cd => cd.id === novoId);
            if (novoCard) novoCard.departamentos = [...escolhidos];
            marcarReuniao(novoId, status);
        }

        redesenharReunioes();
        showToast('Item criado.', 'success');
    };

    form.querySelector('.pend-novo-criar').addEventListener('click', criar);
    form.querySelector('.pend-novo-cancelar').addEventListener('click', () => form.remove());
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); criar(); }
        if (e.key === 'Escape') { e.preventDefault(); form.remove(); }
    });
}

function abrirNovoItemDeReuniao(status) {
    if (document.getElementById('cardModal')) { openCardModalForCreate({ reuniaoStatus: status }); return; }
    location.href = `board.html?dept=${encodeURIComponent(CURRENT_DEPARTMENT)}&novaReuniao=${encodeURIComponent(status)}&voltar=reunioes`;
}

function voltarParaReunioes() {
    return new URLSearchParams(location.search).get('voltar') === 'reunioes';
}

// Quadro aberto a partir da página de Reuniões: abre a tela pedida na URL
function abrirPedidoDaUrlDeReunioes() {
    const params = new URLSearchParams(location.search);
    if (params.get('voltar') !== 'reunioes') return;
    document.body.classList.add('modo-so-modal');
    const nova = params.get('novaReuniao');
    const tarefa = params.get('tarefa');
    if (nova && REUNIAO_COLUNAS.some(col => col.key === nova)) openCardModalForCreate({ reuniaoStatus: nova });
    else if (tarefa && (state.cards || []).some(c => c.id === tarefa)) openViewModal(tarefa);
    else location.href = urlDeReunioes(); // pedido que não existe mais
}

// Edição no próprio lugar (clique no texto). Enter salva o título; nos
// campos de várias linhas, Enter quebra linha e clicar fora salva. Esc cancela.
function editarTextoDaReuniao(el, valorAtual, aoSalvar, multilinha) {
    if (isObserver || el.isContentEditable) return;
    el.textContent = valorAtual || '';
    el.contentEditable = 'true';
    el.classList.add('is-editing');
    el.focus();
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);

    const terminar = (salvar) => {
        el.removeEventListener('blur', aoSair);
        el.removeEventListener('keydown', aoTecla);
        el.removeEventListener('paste', aoColar);
        el.contentEditable = 'false';
        el.classList.remove('is-editing');
        if (salvar) {
            const novo = el.innerText.replace(/ /g, ' ').trim();
            if (novo !== (valorAtual || '')) aoSalvar(novo);
        }
        redesenharReunioes();
    };
    const aoSair = () => terminar(true);
    const aoTecla = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); terminar(false); }
        else if (e.key === 'Enter' && !multilinha) { e.preventDefault(); terminar(true); }
    };
    const aoColar = (e) => {
        e.preventDefault();
        document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    };
    el.addEventListener('blur', aoSair);
    el.addEventListener('keydown', aoTecla);
    el.addEventListener('paste', aoColar);
}

// Edição completa do item, dentro da própria aba (sem ir pro quadro): título,
// detalhe, observação, coluna do quadro, status da reunião e departamentos.
function htmlDeEdicaoDoCard(c) {
    const pessoas = (state.people || []).filter(p => (!p.isDone && p.id !== 'suggestions') || p.id === c.personId);
    const colunaAtual = statusDaReuniao(c);
    return `
    <div class="reu-card reu-card-edit reu-card-${colunaAtual}" data-card-id="${escapeHtml(c.id)}">
        <div class="reu-card-topo"><span class="reu-card-num">Editando #${c.reuniaoNum || '?'}</span></div>
        <label class="reu-edit-rotulo">Título</label>
        <input type="text" class="reu-edit-titulo" maxlength="200" value="${escapeHtml(c.title)}">
        <label class="reu-edit-rotulo">Detalhe</label>
        <textarea class="reu-edit-resumo" rows="3">${escapeHtml(c.resumo || '')}</textarea>
        <label class="reu-edit-rotulo">Observação</label>
        <textarea class="reu-edit-obs" rows="2">${escapeHtml(c.observacao || '')}</textarea>
        <div class="reu-edit-linha">
            <div><label class="reu-edit-rotulo">Coluna</label>
                <select class="reu-edit-pessoa">${pessoas.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === c.personId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select></div>
            <div><label class="reu-edit-rotulo">Status</label>
                <select class="reu-edit-status">${REUNIAO_COLUNAS.map(o => `<option value="${o.key}" ${o.key === colunaAtual ? 'selected' : ''}>${o.label}</option>`).join('')}</select></div>
        </div>
        <label class="reu-edit-rotulo">Departamentos</label>
        <div class="reu-edit-deptos">${gradeDeDepartamentosHtml(c.departamentos || [])}</div>
        <div class="pend-novo-acoes">
            <button type="button" class="pend-novo-cancelar" data-reu-edit-cancelar>Cancelar</button>
            <button type="button" class="pend-novo-criar" data-reu-edit-salvar>Salvar</button>
        </div>
    </div>`;
}

function ligarEdicaoDoCard(el, card) {
    const marcados = [...(card.departamentos || [])];
    el.querySelectorAll('.reu-edit-deptos .depto-chip').forEach(chip => {
        chip.addEventListener('click', () => {
            const nome = chip.dataset.depto;
            const i = marcados.indexOf(nome);
            if (i >= 0) marcados.splice(i, 1); else marcados.push(nome);
            chip.classList.toggle('is-on', i < 0);
        });
    });

    const fechar = () => { reunioesEditando = null; redesenharReunioes(); };
    el.querySelector('[data-reu-edit-cancelar]').addEventListener('click', fechar);
    el.querySelector('[data-reu-edit-salvar]').addEventListener('click', () => {
        const titulo = el.querySelector('.reu-edit-titulo').value.trim();
        if (!titulo) { showToast('Escreva um título.'); el.querySelector('.reu-edit-titulo').focus(); return; }

        card.title = titulo;
        card.resumo = el.querySelector('.reu-edit-resumo').value.trim();
        card.observacao = el.querySelector('.reu-edit-obs').value.trim();
        card.personId = el.querySelector('.reu-edit-pessoa').value;
        card.departamentos = marcados;
        const novoStatus = el.querySelector('.reu-edit-status').value;
        persistCard(card);
        setTimeout(() => logAudit(`Reuniões: editou o item "${card.title}"`), 0);
        showToast('Item atualizado.', 'success');
        if (novoStatus !== statusDaReuniao(card)) mudarStatusDaReuniao(card, novoStatus, fechar);
        else fechar();
    });
    el.querySelector('.reu-edit-titulo').focus();
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });
}

// Anexos do card nas Reuniões: são os MESMOS da tarefa do quadro (card.attachments)
function anexosDaReuniaoHtml(c) {
    const anexos = c.attachments || [];
    const itens = anexos.map(att => att.isImage
        ? `<a href="${escapeHtml(att.url)}" target="_blank" class="reu-anexo-img" title="${escapeHtml(att.name)}"><img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name)}"></a>`
        : `<a href="${escapeHtml(att.url)}" target="_blank" download="${escapeHtml(att.name)}" class="reu-anexo-doc" title="${escapeHtml(att.name)}"><i class="fa-solid fa-paperclip"></i> ${escapeHtml(att.name)}</a>`
    ).join('');
    const botao = isObserver ? '' : `<label class="depto-editar reu-anexo-add" title="Anexar arquivo (qualquer tipo)"><i class="fa-solid fa-paperclip"></i> Anexo<input type="file" multiple hidden data-reu-anexo-input></label>`;
    if (!itens && !botao) return '';
    return `<div class="reu-card-anexos">${itens}${botao}</div>`;
}

function renderReunioesView(container) {
    const todosSemFiltro = cardsDeReuniao();
    // Atribuições: quem está atribuído (responsáveis) nos itens de reunião.
    const atribuidos = [];
    todosSemFiltro.forEach(c => (c.assignees || []).forEach(n => { if (n && !atribuidos.includes(n)) atribuidos.push(n); }));
    atribuidos.sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const semAtribuicao = todosSemFiltro.filter(c => !(c.assignees || []).length).length;
    if (reunioesFiltroAtribuido && reunioesFiltroAtribuido !== '__sem__' && !atribuidos.includes(reunioesFiltroAtribuido)) reunioesFiltroAtribuido = '';
    if (reunioesFiltroAtribuido === '__sem__' && !semAtribuicao) reunioesFiltroAtribuido = '';

    const contaDepto = (d) => todosSemFiltro.filter(c => (c.departamentos || []).includes(d)).length;
    const deptosEmUso = DEPARTAMENTOS_REUNIAO.filter(d => contaDepto(d) > 0);
    // Todos os departamentos ficam na lista, com quantos itens cada um tem; o filtro nunca "some".
    const filtroDeptoValido = !reunioesFiltroDepto || DEPARTAMENTOS_REUNIAO.includes(reunioesFiltroDepto);
    if (!filtroDeptoValido) reunioesFiltroDepto = '';
    let todos = todosSemFiltro;
    if (reunioesFiltroDepto) todos = todos.filter(c => (c.departamentos || []).includes(reunioesFiltroDepto));
    if (reunioesFiltroAtribuido === '__sem__') todos = todos.filter(c => !(c.assignees || []).length);
    else if (reunioesFiltroAtribuido) todos = todos.filter(c => (c.assignees || []).includes(reunioesFiltroAtribuido));
    const nomeDaPessoa = (id) => ((state.people || []).find(p => p.id === id) || {}).name || '—';

    // Colunas (pessoas) que têm item de reunião — alimentam o filtro e o gráfico
    const pessoasIds = [];
    todos.forEach(c => { if (!pessoasIds.includes(c.personId)) pessoasIds.push(c.personId); });
    if (reunioesFiltroPessoa && !pessoasIds.includes(reunioesFiltroPessoa)) reunioesFiltroPessoa = '';

    const visiveis = reunioesFiltroPessoa ? todos.filter(c => c.personId === reunioesFiltroPessoa) : todos;
    const porStatus = {};
    REUNIAO_COLUNAS.forEach(col => { porStatus[col.key] = visiveis.filter(c => statusDaReuniao(c) === col.key); });

    const total = visiveis.length;
    const concl = porStatus.concluido.length;
    const pct = total ? Math.round((concl / total) * 100) : 0;

    const kpis = [
        { rotulo: 'Total', valor: total, cor: '#16243c' },
        { rotulo: 'Concluído', valor: concl, cor: '#1f9d57' },
        { rotulo: 'Em andamento', valor: porStatus.andamento.length, cor: '#2563eb' },
        { rotulo: 'Pendente', valor: porStatus.pendente.length, cor: '#d23b3b' },
        { rotulo: '% Concluído', valor: pct + '%', cor: '#1f3a63' }
    ].map(k => `
        <div class="reu-kpi" style="border-left-color:${k.cor}">
            <span class="reu-kpi-rotulo">${k.rotulo}</span>
            <span class="reu-kpi-valor" style="color:${k.cor}">${k.valor}</span>
        </div>`).join('');

    // Evolução por departamento (item com vários departamentos conta em cada um)
    const gruposGrafico = DEPARTAMENTOS_REUNIAO
        .map(d => ({ nome: d, cs: visiveis.filter(c => (c.departamentos || []).includes(d)) }));
    gruposGrafico.push({ nome: 'Sem departamento', cs: visiveis.filter(c => !(c.departamentos || []).length) });
    const linhasGrafico = gruposGrafico.filter(g => g.cs.length).map(({ nome, cs }) => {
        const n = cs.length;
        const cont = key => cs.filter(c => statusDaReuniao(c) === key).length;
        const p = Math.round((cont('concluido') / n) * 100);
        const seg = key => `<span class="reu-seg reu-seg-${key}" style="width:${(cont(key) / n) * 100}%" title="${REUNIAO_COLUNAS.find(c => c.key === key).label}: ${cont(key)}"></span>`;
        return `
            <div class="reu-grafico-linha">
                <span class="reu-grafico-nome">${escapeHtml(nome)}</span>
                <span class="reu-grafico-pct">${p}%</span>
                <span class="reu-grafico-barra">${seg('concluido')}${seg('andamento')}${seg('pendente')}</span>
            </div>`;
    }).join('');

    const legenda = [['concluido', 'Concluído'], ['andamento', 'Em Andamento'], ['pendente', 'Pendente']]
        .map(([k, l]) => `<span class="reu-legenda-item"><i class="reu-seg-${k}"></i> ${l}</span>`).join('');

    // Um filtro só: colunas do quadro e departamentos (valor "p:<id>" ou "d:<nome>")
    const opcoesFiltro = '<option value="">Todas as colunas</option>'
        + `<optgroup label="Colunas">${[...new Set(todosSemFiltro.map(c => c.personId))].map(pid => `<option value="p:${escapeHtml(pid)}" ${pid === reunioesFiltroPessoa ? 'selected' : ''}>${escapeHtml(nomeDaPessoa(pid))}</option>`).join('')}</optgroup>`
        + `<optgroup label="Departamentos">${DEPARTAMENTOS_REUNIAO.map(d => `<option value="d:${escapeHtml(d)}" ${d === reunioesFiltroDepto ? 'selected' : ''}>${escapeHtml(d)} (${contaDepto(d)})</option>`).join('')}</optgroup>`;

    const colunasHtml = REUNIAO_COLUNAS.map(col => {
        const itens = porStatus[col.key].slice().sort((a, b) => (a.reuniaoNum || 0) - (b.reuniaoNum || 0));
        const cards = itens.map(c => {
            if (reunioesEditando === c.id && !isObserver) return htmlDeEdicaoDoCard(c);
            const opcoes = REUNIAO_COLUNAS.map(o => `<option value="${o.key}" ${o.key === col.key ? 'selected' : ''}>${o.label}</option>`).join('');
            return `
            <div class="reu-card reu-card-${col.key}" data-card-id="${escapeHtml(c.id)}" ${isObserver ? '' : 'draggable="true"'}>
                <div class="reu-card-topo">
                    <span class="reu-card-num">#${c.reuniaoNum || '?'} · ${escapeHtml(nomeDaPessoa(c.personId))}</span>
                    <span class="reu-card-acoes">
                        ${isObserver ? '' : '<button type="button" class="reu-icone" data-reu-editar title="Editar este item"><i class="fa-solid fa-pen"></i></button>'}
                        ${isObserver ? '' : '<button type="button" class="reu-icone" data-reu-tirar title="Tirar das reuniões (a tarefa continua no quadro)">&times;</button>'}
                    </span>
                </div>
                <div class="reu-card-titulo" data-reu-campo="titulo">${escapeHtml(c.title)}</div>
                ${(c.assignees || []).length ? `<div class="reu-card-atrib"><i class="fa-solid fa-user-check"></i> ${(c.assignees || []).map(n => escapeHtml(n)).join(', ')}</div>` : ''}
                <div class="reu-card-deptos">
                    ${(c.departamentos || []).map(d => `<span class="depto-tag">${escapeHtml(d)}</span>`).join('')}
                    ${isObserver ? '' : `<button type="button" class="depto-editar" data-reu-deptos-toggle title="Escolher os departamentos">${(c.departamentos || []).length ? '<i class="fa-solid fa-pen"></i>' : '+ Departamentos'}</button>`}
                </div>
                ${reunioesDeptoAberto === c.id && !isObserver ? `<div class="reu-deptos-picker">${gradeDeDepartamentosHtml(c.departamentos || [])}<button type="button" class="depto-fechar" data-reu-deptos-fechar>Pronto</button></div>` : ''}
                <div class="reu-card-detalhe ${(c.resumo || '').trim() ? '' : 'is-vazio'}" data-reu-campo="resumo">${(c.resumo || '').trim() ? escapeHtml(c.resumo) : 'Adicionar detalhe...'}</div>
                <div class="reu-card-obs"><b>Obs:</b> <span class="${(c.observacao || '').trim() ? '' : 'is-vazio'}" data-reu-campo="observacao">${(c.observacao || '').trim() ? escapeHtml(c.observacao) : 'adicionar observação...'}</span></div>
                ${anexosDaReuniaoHtml(c)}
                <div class="reu-card-rodape">
                    <select class="reu-status" ${isObserver ? 'disabled' : ''}>${opcoes}</select>
                </div>
            </div>`;
        }).join('');
        return `
        <section class="reu-coluna reu-coluna-${col.key}" data-status="${col.key}">
            <header class="reu-coluna-cab"><span><i class="reu-ponto" style="background:${col.cor}"></i> ${col.label}</span><span class="reu-contagem">${itens.length}</span></header>
            <div class="reu-coluna-lista">${cards}</div>
            ${isObserver ? '' : `<button type="button" class="reu-novo" data-reu-novo="${col.key}">+ Novo item</button>`}
        </section>`;
    }).join('');

    container.innerHTML = `
        <div class="reu-wrap">
            <div class="reu-topo">
                <div>
                    <h2><i class="fa-solid fa-users"></i> Reuniões — Pendências</h2>
                    <p>${total} item(ns) · clique em qualquer texto para editar, arraste os cards entre colunas</p>
                </div>
                <select id="reuFiltro" class="reu-filtro">${opcoesFiltro}</select>
            </div>
            <div class="reu-kpis">${kpis}</div>
            <div class="reu-filtros">
                <label class="reu-filtro-campo"><span>Atribuído a</span>
                    <select id="reuFiltroAtribuido">
                        <option value="">Todas as atribuições</option>
                        ${atribuidos.map(n => `<option value="${escapeHtml(n)}" ${n === reunioesFiltroAtribuido ? 'selected' : ''}>${escapeHtml(n)} (${todosSemFiltro.filter(c => (c.assignees || []).includes(n)).length})</option>`).join('')}
                        <option value="__sem__" ${reunioesFiltroAtribuido === '__sem__' ? 'selected' : ''}>Sem atribuição (${semAtribuicao})</option>
                    </select>
                </label>
                ${(reunioesFiltroDepto || reunioesFiltroAtribuido || reunioesFiltroPessoa) ? '<button type="button" class="reu-filtro-limpar" id="reuFiltroLimpar">Limpar filtros</button>' : ''}
            </div>
            <div class="reu-grafico">
                <h3>Evolução por departamento</h3>
                <div class="reu-legenda">${legenda}</div>
                ${linhasGrafico || '<p class="reu-vazio">Nenhum item nas reuniões ainda. Use "+ Novo item" ou o botão de pessoas numa tarefa do quadro.</p>'}
            </div>
            <div class="reu-colunas">${colunasHtml}</div>
        </div>`;

    container.querySelector('#reuFiltro').addEventListener('change', (e) => {
        const v = e.target.value;
        reunioesFiltroPessoa = v.startsWith('p:') ? v.slice(2) : '';
        reunioesFiltroDepto = v.startsWith('d:') ? v.slice(2) : '';
        redesenharReunioes();
    });
    container.querySelector('#reuFiltroAtribuido').addEventListener('change', (e) => {
        reunioesFiltroAtribuido = e.target.value;
        redesenharReunioes();
    });
    const limpar = container.querySelector('#reuFiltroLimpar');
    if (limpar) limpar.addEventListener('click', () => {
        reunioesFiltroDepto = '';
        reunioesFiltroAtribuido = '';
        reunioesFiltroPessoa = '';
        redesenharReunioes();
    });

    container.querySelectorAll('[data-reu-novo]').forEach(btn => {
        btn.addEventListener('click', () => abrirFormularioDeNovoItemDeReuniao(btn));
    });

    container.querySelectorAll('.reu-card').forEach(el => {
        const id = el.dataset.cardId;
        const card = state.cards.find(c => c.id === id);
        if (!card) return;

        if (el.classList.contains('reu-card-edit')) { ligarEdicaoDoCard(el, card); return; }

        const editar = el.querySelector('[data-reu-editar]');
        if (editar) editar.addEventListener('click', () => { reunioesEditando = id; reunioesDeptoAberto = null; redesenharReunioes(); });

        const inputAnexo = el.querySelector('[data-reu-anexo-input]');
        if (inputAnexo) inputAnexo.addEventListener('change', async () => {
            const arquivos = Array.from(inputAnexo.files || []);
            if (!arquivos.length) return;
            showToast(`Enviando ${arquivos.length} anexo(s)...`);
            const novos = await processFiles(arquivos);
            card.attachments = [...(card.attachments || []), ...novos];
            persistCard(card);
            setTimeout(() => logAudit(`Reuniões: anexou ${novos.length} arquivo(s) em "${card.title}"`), 0);
            showToast('Anexo adicionado.', 'success');
            redesenharReunioes();
        });
        const tirar = el.querySelector('[data-reu-tirar]');
        if (tirar) tirar.addEventListener('click', () => tirarDasReunioes(id));

        const alternarSeletor = el.querySelector('[data-reu-deptos-toggle]');
        if (alternarSeletor) {
            alternarSeletor.addEventListener('click', () => {
                reunioesDeptoAberto = reunioesDeptoAberto === id ? null : id;
                redesenharReunioes();
            });
        }
        const fecharSeletor = el.querySelector('[data-reu-deptos-fechar]');
        if (fecharSeletor) {
            fecharSeletor.addEventListener('click', () => { reunioesDeptoAberto = null; redesenharReunioes(); });
        }
        el.querySelectorAll('.reu-deptos-picker .depto-chip').forEach(chip => {
            chip.addEventListener('click', () => {
                const nome = chip.dataset.depto;
                const atual = card.departamentos || [];
                card.departamentos = atual.includes(nome) ? atual.filter(d => d !== nome) : [...atual, nome];
                persistCard(card);
                redesenharReunioes();
            });
        });

        el.querySelector('.reu-status').addEventListener('change', (e) => {
            mudarStatusDaReuniao(card, e.target.value, redesenharReunioes);
        });

        const campos = {
            titulo: [card.title, (v) => { if (v) { card.title = v; persistCard(card); logAudit(`Reuniões: renomeou a tarefa "${v}"`); } }, false],
            resumo: [card.resumo, (v) => { card.resumo = v; persistCard(card); }, true],
            observacao: [card.observacao, (v) => { card.observacao = v; persistCard(card); }, true]
        };
        el.querySelectorAll('[data-reu-campo]').forEach(campo => {
            const [valor, salvar, multi] = campos[campo.dataset.reuCampo];
            campo.addEventListener('click', () => editarTextoDaReuniao(campo, valor, salvar, multi));
        });

        if (!isObserver) {
            el.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', 'reu:' + id);
                el.classList.add('is-dragging');
            });
            el.addEventListener('dragend', () => el.classList.remove('is-dragging'));
        }
    });

    if (!isObserver) {
        container.querySelectorAll('.reu-coluna').forEach(colEl => {
            colEl.addEventListener('dragover', (e) => { e.preventDefault(); colEl.classList.add('is-drop'); });
            colEl.addEventListener('dragleave', (e) => { if (!colEl.contains(e.relatedTarget)) colEl.classList.remove('is-drop'); });
            colEl.addEventListener('drop', (e) => {
                e.preventDefault();
                colEl.classList.remove('is-drop');
                const dado = e.dataTransfer.getData('text/plain') || '';
                if (!dado.startsWith('reu:')) return;
                const card = state.cards.find(c => c.id === dado.slice(4));
                if (!card || statusDaReuniao(card) === colEl.dataset.status) return;
                mudarStatusDaReuniao(card, colEl.dataset.status, redesenharReunioes);
            });
        });
    }
}

// ==========================================
// HISTÓRICO DE EXCLUÍDOS (restaurar post-its apagados)
// ==========================================
// Diferente da Lixeira (que vive dentro do blob do quadro), este histórico
// vem de uma tabela do servidor (cards_deleted) que guarda a linha inteira de
// cada post-it apagado e nunca é limpa. Também lista o que só existe em
// arquivos de backup (apagado antes do histórico existir). Só Admin vê o botão.

let historicoExcluidosTimer = null;

async function buscarExcluidosNoServidor() {
    const q = document.getElementById('deletedHistorySearch').value.trim();
    const de = document.getElementById('deletedHistoryFrom').value;
    const ate = document.getElementById('deletedHistoryTo').value;
    let url = apiUrl('list_deleted_cards.php');
    if (q) url += `&q=${encodeURIComponent(q)}`;
    if (de) url += `&de=${encodeURIComponent(de)}`;
    if (ate) url += `&ate=${encodeURIComponent(ate)}`;
    try {
        const res = await apiFetch(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
    } catch (err) {
        console.error('Não foi possível buscar o histórico de excluídos:', err);
        return null;
    }
}

async function renderHistoricoExcluidos() {
    const list = document.getElementById('deletedHistoryList');
    list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Buscando...</p>';
    const itens = await buscarExcluidosNoServidor();
    if (itens === null) {
        list.innerHTML = '<p style="color:var(--red); font-size:0.85rem;">Não foi possível buscar o histórico. Tente de novo.</p>';
        return;
    }
    if (itens.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma tarefa excluída encontrada com esse filtro.</p>';
        return;
    }

    list.innerHTML = '';
    itens.forEach(item => {
        const d = new Date(item.deletedAt);
        const dataTxt = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const pessoa = (state.people || []).find(p => p.id === item.personId);
        const onde = pessoa ? pessoa.name : 'coluna não existe mais';
        const quando = item.source === 'backup' ? `Ainda existia em ${dataTxt}` : `Excluída em ${dataTxt}${item.deletedBy ? ' por ' + escapeHtml(deriveNameFromEmail(item.deletedBy)) : ''}`;

        const row = document.createElement('div');
        row.className = 'archived-item';
        row.innerHTML = `
            <div class="archived-item-info">
                <h4>${escapeHtml(item.title || '(sem título)')}${item.source === 'backup' ? ' <span class="deleted-history-badge">backup</span>' : ''}</h4>
                <p>${quando} · coluna: ${escapeHtml(onde)}${item.reason && item.source !== 'backup' ? ' · ' + escapeHtml(item.reason) : ''}</p>
            </div>
            <div class="archived-item-actions">
                <button type="button" class="btn-secondary" data-action="restore">Restaurar</button>
            </div>
        `;
        const btn = row.querySelector('[data-action="restore"]');
        btn.addEventListener('click', async () => {
            btn.disabled = true;
            btn.textContent = 'Restaurando...';
            const r = await restaurarExcluido(item);
            if (r.ok) {
                showToast(`"${item.title}" foi restaurada!`, 'success');
                renderHistoricoExcluidos();
            } else {
                btn.disabled = false;
                btn.textContent = 'Restaurar';
                showToast(r.erro || 'Não foi possível restaurar.');
            }
        });
        list.appendChild(row);
    });
}

async function restaurarExcluido(item) {
    try {
        const res = await apiFetch(apiUrl('restore_deleted_card.php'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source: item.source, historyId: item.historyId, file: item.file, cardId: item.cardId })
        });
        const dados = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, erro: dados.error };

        // Traz o post-it de volta pra tela. Mantém a versão local dos que
        // ainda têm salvamento pendente, pra não perder edição em andamento.
        const frescos = await fetchCardsFromServer();
        if (frescos) {
            state.cards = frescos.map(fc => (pendingCardSaves.has(fc.id) && state.cards.find(c => c.id === fc.id)) || fc);
            renderBoard();
        }
        logAudit(`Restaurou do histórico de excluídos a tarefa "${item.title}"`);
        return { ok: true };
    } catch (err) {
        return { ok: false, erro: 'Falha de conexão ao restaurar.' };
    }
}

function setupHistoricoExcluidos(visivel) {
    const btn = document.getElementById('deletedHistoryBtn');
    const modal = document.getElementById('deletedHistoryModal');
    if (!btn || !modal) return;
    if (!visivel) { btn.style.display = 'none'; return; }

    btn.style.display = 'inline-flex';
    btn.addEventListener('click', () => {
        modal.style.display = 'flex';
        renderHistoricoExcluidos();
    });
    document.getElementById('closeDeletedHistoryBtn').addEventListener('click', () => { modal.style.display = 'none'; });

    const agendar = () => {
        clearTimeout(historicoExcluidosTimer);
        historicoExcluidosTimer = setTimeout(renderHistoricoExcluidos, 300);
    };
    ['deletedHistorySearch', 'deletedHistoryFrom', 'deletedHistoryTo'].forEach(id => {
        document.getElementById(id).addEventListener('input', agendar);
    });
    document.getElementById('deletedHistoryClear').addEventListener('click', () => {
        ['deletedHistorySearch', 'deletedHistoryFrom', 'deletedHistoryTo'].forEach(id => { document.getElementById(id).value = ''; });
        renderHistoricoExcluidos();
    });
}

// ==========================================
// LIXEIRA
// ==========================================

function restoreFromTrash(trashId) {
    const item = state.trash.find(t => t.id === trashId);
    if (!item) return;

    const personExists = state.people.some(p => p.id === item.personId);
    const targetPersonId = personExists ? item.personId : (state.people.find(p => !p.isDone) || state.people[0])?.id;

    const restored = { ...item };
    delete restored.deletedAt;
    delete restored.deleteReason;
    restored.personId = targetPersonId;

    state.cards.push(restored);
    state.trash = state.trash.filter(t => t.id !== trashId);
    persistCard(restored);
    saveState();
    logAudit(`Restaurou da lixeira a tarefa "${item.title}"`);
}

function deleteFromTrashPermanently(trashId) {
    state.trash = state.trash.filter(t => t.id !== trashId);
    saveState();
}

// ==========================================
// CENTRAL DE ERROS
// ==========================================

function logError(message, howToFix) {
    if (!state.errorLog) state.errorLog = [];
    state.errorLog.unshift({ ts: Date.now(), message, howToFix: howToFix || 'Tente novamente. Se persistir, recarregue a página.' });
    if (state.errorLog.length > 100) state.errorLog.length = 100;
    saveState();
    updateErrorLogBadge();
}

function updateErrorLogBadge() {
    const badge = document.getElementById('errorLogBadge');
    if (!badge) return;
    const count = (state.errorLog || []).length;
    if (count > 0) {
        badge.textContent = count;
        badge.style.display = 'inline-flex';
    } else {
        badge.style.display = 'none';
    }
}

function renderErrorLogList() {
    const list = document.getElementById('errorLogList');
    if (!state.errorLog || state.errorLog.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhum erro registrado. Tudo funcionando normalmente.</p>';
        return;
    }

    list.innerHTML = state.errorLog.map(entry => {
        const date = new Date(entry.ts);
        const dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        return `
            <div class="audit-item">
                <div class="audit-item-meta">
                    <span class="audit-item-user" style="color:#bf3a3a;">${escapeHtml(entry.message)}</span>
                    <span>${dateStr}</span>
                </div>
                <div style="color:var(--text-muted); font-size:0.8rem; margin-top:0.3rem;"><i class="fa-solid fa-lightbulb"></i> ${escapeHtml(entry.howToFix)}</div>
            </div>
        `;
    }).join('');
}

function renderTrashList() {
    const list = document.getElementById('trashList');
    if (!state.trash || state.trash.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">A lixeira está vazia.</p>';
        return;
    }

    list.innerHTML = '';
    state.trash.slice().reverse().forEach(item => {
        const date = new Date(item.deletedAt);
        const dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

        const row = document.createElement('div');
        row.className = 'archived-item';
        row.innerHTML = `
            <div class="archived-item-info">
                <h4>${escapeHtml(item.title)}</h4>
                <p>${escapeHtml(item.deleteReason || '')} — ${dateStr}</p>
            </div>
            <div class="archived-item-actions">
                <button type="button" class="btn-secondary" data-action="restore">Restaurar</button>
                <button type="button" class="btn-secondary" data-action="delete">Excluir de vez</button>
            </div>
        `;
        row.querySelector('[data-action="restore"]').addEventListener('click', () => {
            restoreFromTrash(item.id);
            renderTrashList();
            renderBoard();
            showToast('Tarefa restaurada!', 'success');
        });
        row.querySelector('[data-action="delete"]').addEventListener('click', () => {
            showConfirm('Excluir esta tarefa definitivamente? Essa ação não pode ser desfeita.', () => {
                deleteFromTrashPermanently(item.id);
                renderTrashList();
            });
        });
        list.appendChild(row);
    });
}

// ==========================================
// MODELOS DE POST-IT
// ==========================================

let templateIdCounter = 0;

function saveCurrentFormAsTemplate() {
    const title = document.getElementById('cardTitle').value.trim();
    const desc = document.getElementById('cardDesc').value;
    const color = document.getElementById('cardColor').value;
    const priority = document.getElementById('cardPriority').value;

    if (!title) {
        showToast('Preencha ao menos o título antes de salvar como modelo.');
        return;
    }

    templateIdCounter++;
    state.templates.push({
        id: `tpl_${Date.now()}_${templateIdCounter}`,
        title,
        lines: desc.split('\n').map(l => l.trim()).filter(l => l !== ''),
        color,
        priority,
        resumo: (document.getElementById('cardResumo').value || '').trim()
    });
    saveState();
    populateTemplateSelect();
    showToast('Modelo salvo com sucesso!', 'success');
}

function applyTemplateToForm(templateId) {
    const tpl = state.templates.find(t => t.id === templateId);
    if (!tpl) return;
    document.getElementById('cardTitle').value = tpl.title;
    document.getElementById('cardDesc').value = tpl.lines.join('\n');
    document.getElementById('cardColor').value = tpl.color;
    document.getElementById('cardPriority').value = tpl.priority;
    document.getElementById('cardResumo').value = tpl.resumo || '';
    updateChecklistLineNumbers();
}

function populateTemplateSelect() {
    const select = document.getElementById('templateSelect');
    if (!select) return;
    select.innerHTML = '<option value="">Nenhum</option>';
    state.templates.forEach(tpl => {
        const option = document.createElement('option');
        option.value = tpl.id;
        option.textContent = tpl.title;
        select.appendChild(option);
    });
}

function removeTemplate(templateId) {
    state.templates = state.templates.filter(t => t.id !== templateId);
    saveState();
    populateTemplateSelect();
}

function renderTemplatesList() {
    const list = document.getElementById('templatesList');
    if (!state.templates || state.templates.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhum modelo salvo ainda. Abra "Nova Tarefa" e clique em "Salvar como Modelo".</p>';
        return;
    }

    list.innerHTML = '';
    state.templates.forEach(tpl => {
        const row = document.createElement('div');
        row.className = 'member-row';
        row.innerHTML = `
            <span class="member-row-name">${escapeHtml(tpl.title)}</span>
            <div class="member-row-actions">
                <button type="button" class="btn-secondary" data-action="use">Usar</button>
                <button type="button" class="remove-row-btn" title="Remover">&times;</button>
            </div>
        `;
        row.querySelector('[data-action="use"]').addEventListener('click', () => {
            document.getElementById('templatesModal').style.display = 'none';
            openCardModalForCreate();
            applyTemplateToForm(tpl.id);
        });
        row.querySelector('.remove-row-btn').addEventListener('click', () => {
            removeTemplate(tpl.id);
            renderTemplatesList();
        });
        list.appendChild(row);
    });
}

// ==========================================
// ETIQUETAS
// ==========================================

let labelIdCounter = 0;

function addLabel(name, color) {
    labelIdCounter++;
    const id = `label_${Date.now()}_${labelIdCounter}`;
    state.labels.push({ id, name, color });
    saveState();
    logAudit(`Criou a etiqueta "${name}"`);
}

function removeLabel(id) {
    const label = state.labels.find(l => l.id === id);
    state.labels = state.labels.filter(l => l.id !== id);
    state.cards.forEach(c => { if (c.labelIds) c.labelIds = c.labelIds.filter(lid => lid !== id); });
    saveState();
    if (label) logAudit(`Removeu a etiqueta "${label.name}"`);
}

function renderLabelsList() {
    const list = document.getElementById('labelsList');
    if (state.labels.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma etiqueta ainda.</p>';
        return;
    }

    list.innerHTML = '';
    state.labels.forEach(label => {
        const row = document.createElement('div');
        row.className = 'member-row';
        row.innerHTML = `
            <span class="label-swatch-row">
                <span class="label-swatch-dot" style="background:${label.color}"></span>
                <span class="member-row-name">${escapeHtml(label.name)}</span>
            </span>
            <button type="button" class="remove-row-btn" title="Remover">&times;</button>
        `;
        row.querySelector('.remove-row-btn').addEventListener('click', () => {
            removeLabel(label.id);
            renderLabelsList();
        });
        list.appendChild(row);
    });
}

// ==========================================
// FIGURINHAS (STICKERS)
// ==========================================

const STICKERS = [
    { id: 'attention', icon: 'fa-triangle-exclamation', label: 'Atenção' },
    { id: 'approved', icon: 'fa-circle-check', label: 'Aprovado' },
    { id: 'well_done', icon: 'fa-hands-clapping', label: 'Muito Bem' },
    { id: 'redo', icon: 'fa-rotate', label: 'Refazer' },
    { id: 'siren', icon: 'fa-bell', label: 'Urgente' }
];

let selectedStickerId = null;
let selectedCoverImage = null;

function renderCoverPreview(coverImage) {
    selectedCoverImage = coverImage || null;
    const container = document.getElementById('cardCoverPreview');
    if (!container) return;

    if (selectedCoverImage) {
        container.innerHTML = `
            <span class="cover-preview-thumb-wrap">
                <img src="${selectedCoverImage}" alt="Capa">
                <button type="button" class="cover-preview-remove" title="Remover capa">&times;</button>
            </span>
        `;
        container.querySelector('.cover-preview-remove').addEventListener('click', () => {
            renderCoverPreview(null);
            document.getElementById('cardCoverInput').value = '';
        });
    } else {
        container.innerHTML = '';
    }
}

function renderStickerPicker(currentStickerId) {
    const container = document.getElementById('stickerPicker');
    if (!container) return;
    selectedStickerId = currentStickerId || null;

    container.innerHTML = STICKERS.map(s => `
        <div class="sticker-option ${selectedStickerId === s.id ? 'is-selected' : ''}" data-sticker-id="${s.id}">
            <span class="sticker-emoji"><i class="fa-solid ${s.icon}"></i></span>
            <span class="sticker-label">${s.label}</span>
        </div>
    `).join('') + `
        <div class="sticker-option ${!selectedStickerId ? 'is-selected' : ''}" data-sticker-id="">
            <span class="sticker-emoji"><i class="fa-solid fa-ban"></i></span>
            <span class="sticker-label">Nenhuma</span>
        </div>
    `;

    container.querySelectorAll('.sticker-option').forEach(opt => {
        opt.addEventListener('click', () => {
            selectedStickerId = opt.dataset.stickerId || null;
            container.querySelectorAll('.sticker-option').forEach(o => o.classList.remove('is-selected'));
            opt.classList.add('is-selected');
        });
    });
}

function getStickerById(id) {
    return STICKERS.find(s => s.id === id) || null;
}

// Departamentos da tarefa, no formulário de criar/editar do quadro (backlog).
// Os mesmos departamentos da aba Reuniões; aparecem no post-it e lá também.
function renderDeptoPicker(selecionados) {
    const container = document.getElementById('deptoPickerContainer');
    if (!container) return;
    const marcados = selecionados || [];
    // Começa recolhida (só as duas primeiras linhas); a setinha abre o resto.
    container.innerHTML = `
        <div class="input-group">
            <button type="button" class="depto-recolher" id="deptoPickerToggle" aria-expanded="false">
                <span>Departamentos</span> <small id="deptoPickerQtd"></small>
                <i class="fa-solid fa-chevron-down"></i>
            </button>
            <div class="depto-grid is-recolhido" id="deptoPickerGrid">${DEPARTAMENTOS_REUNIAO.map(d =>
                `<button type="button" class="depto-chip${marcados.includes(d) ? ' is-on' : ''}" data-depto="${escapeHtml(d)}">${escapeHtml(d)}</button>`
            ).join('')}</div>
        </div>`;
    const grid = container.querySelector('#deptoPickerGrid');
    const toggle = container.querySelector('#deptoPickerToggle');
    const atualizarQtd = () => {
        const n = grid.querySelectorAll('.depto-chip.is-on').length;
        container.querySelector('#deptoPickerQtd').textContent = n ? `(${n} marcado${n > 1 ? 's' : ''})` : '';
    };
    toggle.addEventListener('click', () => {
        const aberto = grid.classList.toggle('is-recolhido') === false;
        toggle.setAttribute('aria-expanded', String(aberto));
    });
    container.querySelectorAll('.depto-chip').forEach(chip => {
        chip.addEventListener('click', () => { chip.classList.toggle('is-on'); atualizarQtd(); });
    });
    atualizarQtd();
}

function readSelectedDeptos() {
    return [...document.querySelectorAll('#deptoPickerGrid .depto-chip.is-on')].map(ch => ch.dataset.depto);
}

// Tags de pessoas: só no quadro de Programação, e só destas pessoas (pelo
// primeiro nome de quem já entrou no board — state.knownUsers). Ficam em
// card.assignees — o mesmo campo do "Atribuído a" das Reuniões.
const TAGS_DE_PESSOAS_POR_DEPTO = {
    programacao: ['pedro', 'helena', 'daniela']
};

function nomeDaTagDePessoa(usuario) {
    return String(usuario).includes('@') ? deriveNameFromEmail(usuario) : String(usuario);
}

function quadroTemTagsDePessoas() {
    return !!TAGS_DE_PESSOAS_POR_DEPTO[CURRENT_DEPARTMENT];
}

function ehPessoaDeTag(usuario) {
    const permitidos = TAGS_DE_PESSOAS_POR_DEPTO[CURRENT_DEPARTMENT] || [];
    const primeiro = nomeDaTagDePessoa(usuario).split(' ')[0]
        .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return permitidos.includes(primeiro);
}

function pessoasParaTag(incluir) {
    const lista = (state.knownUsers || []).filter(u => u && u !== BOOTSTRAP_ADMIN_EMAIL && ehPessoaDeTag(u));
    (incluir || []).forEach(u => { if (u && ehPessoaDeTag(u) && !lista.includes(u)) lista.push(u); });
    return lista.sort((a, b) => nomeDaTagDePessoa(a).localeCompare(nomeDaTagDePessoa(b), 'pt-BR'));
}

function renderPessoasTagPicker(selecionados) {
    const container = document.getElementById('pessoasTagPickerContainer');
    if (!container) return;
    if (!quadroTemTagsDePessoas()) { container.innerHTML = ''; return; }
    const marcados = selecionados || [];
    const pessoas = pessoasParaTag(marcados);
    container.innerHTML = `
        <div class="input-group">
            <label>Pessoas (tags)</label>
            <div class="depto-grid" id="pessoasTagPickerGrid">${pessoas.map(u =>
                `<button type="button" class="depto-chip${marcados.includes(u) ? ' is-on' : ''}" data-pessoa-tag="${escapeHtml(u)}" title="${escapeHtml(u)}">${escapeHtml(nomeDaTagDePessoa(u))}</button>`
            ).join('')}</div>
            ${pessoas.length ? '' : `<small class="tags-vazio">${AVISO_SEM_PESSOAS_DE_TAG}</small>`}
        </div>`;
    container.querySelectorAll('.depto-chip').forEach(chip => {
        chip.addEventListener('click', () => chip.classList.toggle('is-on'));
    });
}

const AVISO_SEM_PESSOAS_DE_TAG = 'Pedro, Helena e Daniela aparecem aqui depois que entrarem no board pela primeira vez.';

// Tags no post-it aberto: clicar marca/desmarca e já grava. Quem está
// atribuído por outro caminho (atalho "atribuir a mim") não é mexido.
function renderTagsDoCardAberto(card) {
    const secao = document.getElementById('viewTagsSection');
    const grid = document.getElementById('viewTagsGrid');
    if (!secao || !grid) return;
    if (!quadroTemTagsDePessoas()) { secao.style.display = 'none'; return; }
    secao.style.display = '';

    const marcados = card.assignees || [];
    const pessoas = isObserver ? marcados.filter(ehPessoaDeTag) : pessoasParaTag(marcados);
    grid.innerHTML = pessoas.length
        ? pessoas.map(u => `<button type="button" class="depto-chip${marcados.includes(u) ? ' is-on' : ''}" data-pessoa-tag="${escapeHtml(u)}" title="${escapeHtml(u)}" ${isObserver ? 'disabled' : ''}>${escapeHtml(nomeDaTagDePessoa(u))}</button>`).join('')
        : `<small class="tags-vazio">${isObserver ? 'Nenhuma tag.' : AVISO_SEM_PESSOAS_DE_TAG}</small>`;
    if (isObserver) return;

    grid.querySelectorAll('[data-pessoa-tag]').forEach(chip => chip.addEventListener('click', () => {
        const u = chip.dataset.pessoaTag;
        if (!card.assignees) card.assignees = [];
        const i = card.assignees.indexOf(u);
        if (i === -1) card.assignees.push(u); else card.assignees.splice(i, 1);
        chip.classList.toggle('is-on', i === -1);
        persistCard(card);
        logAudit(`${i === -1 ? 'Marcou' : 'Tirou'} a tag "${nomeDaTagDePessoa(u)}" na tarefa "${card.title}"`);
    }));
}

// Tags marcadas no formulário. Quem já estava atribuído por outro caminho
// (atalho "atribuir a mim") e não aparece como tag continua atribuído.
// Fora de Programação devolve null: o campo não existe e nada muda.
function readSelectedPessoasTag(cardId) {
    if (!quadroTemTagsDePessoas() || !document.getElementById('pessoasTagPickerGrid')) return null;
    const marcadas = [...document.querySelectorAll('#pessoasTagPickerGrid .depto-chip.is-on')].map(ch => ch.dataset.pessoaTag);
    const card = cardId ? (state.cards || []).find(c => c.id === cardId) : null;
    const outros = ((card && card.assignees) || []).filter(u => !ehPessoaDeTag(u));
    return [...outros, ...marcadas];
}

function renderLabelPicker(selectedIds) {
    const container = document.getElementById('labelPickerContainer');
    if (!container) return;
    selectedIds = selectedIds || [];

    if (state.labels.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = `
        <div class="input-group">
            <label>Etiquetas</label>
            <div class="label-picker-list">
                ${state.labels.map(label => `
                    <label class="label-picker-item">
                        <input type="checkbox" class="label-picker-checkbox" value="${label.id}" ${selectedIds.includes(label.id) ? 'checked' : ''}>
                        <span class="label-swatch-dot" style="background:${label.color}"></span>
                        ${escapeHtml(label.name)}
                    </label>
                `).join('')}
            </div>
        </div>
    `;
}

function readSelectedLabelIds() {
    return [...document.querySelectorAll('.label-picker-checkbox:checked')].map(cb => cb.value);
}

// ==========================================
// FAVORITAR POST-IT
// ==========================================

function toggleStar(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.starred = !card.starred;
    persistCard(card);
}

function getMemberRole(name) {
    if (!name || !state.members) return 'Observador';
    return state.members[name] || 'Observador';
}

function setMemberRole(name, role) {
    state.members[name] = role;
    saveState();
    logAudit(`Definiu "${name}" como ${role}`);
}

function removeMember(name) {
    delete state.members[name];
    saveState();
}

function applyObserverMode() {
    isObserver = getMemberRole(currentUserName) === 'Observador';
    document.body.classList.toggle('observer-mode', isObserver);
}

// ==========================================
// GRAVATAR (foto de perfil a partir do e-mail)
// ==========================================

function md5(inputString) {
    // MD5 verificado (constantes geradas via floor(abs(sin(i+1)) * 2^32), algoritmo padrão RFC 1321).
    const K = [];
    for (let i = 0; i < 64; i++) {
        K.push(Math.floor(Math.abs(Math.sin(i + 1)) * Math.pow(2, 32)) | 0);
    }
    const S = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];

    function rotl(n, s) { return (n << s) | (n >>> (32 - s)); }
    function utf8Encode(str) { return unescape(encodeURIComponent(str)); }

    const str = utf8Encode(inputString);
    const len = str.length * 8;
    const nblk = ((len + 64 >> 9) | 0) + 1;
    const M = new Array(nblk * 16).fill(0);

    for (let i = 0; i < str.length; i++) {
        M[i >> 2] |= str.charCodeAt(i) << ((i % 4) * 8);
    }
    M[len >> 5] |= 0x80 << (len % 32);
    M[nblk * 16 - 2] = len;

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;

    for (let blk = 0; blk < nblk; blk++) {
        const chunk = M.slice(blk * 16, blk * 16 + 16);
        let A = a0, B = b0, C = c0, D = d0;

        for (let i = 0; i < 64; i++) {
            let F, g;
            if (i < 16) { F = (B & C) | (~B & D); g = i; }
            else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
            else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
            else { F = C ^ (B | ~D); g = (7 * i) % 16; }

            F = (F + A + K[i] + chunk[g]) | 0;
            A = D; D = C; C = B;
            B = (B + rotl(F, S[i])) | 0;
        }

        a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }

    function toHexLE(n) {
        let s = '';
        for (let i = 0; i < 4; i++) {
            s += ('0' + ((n >>> (i * 8)) & 0xff).toString(16)).slice(-2);
        }
        return s;
    }

    return [a0, b0, c0, d0].map(toHexLE).join('');
}

function gravatarUrl(email, size) {
    size = size || 80;
    const hash = md5((email || '').trim().toLowerCase());
    return `https://www.gravatar.com/avatar/${hash}?d=identicon&s=${size}`;
}

function deriveNameFromEmail(email) {
    if (!email) return '';
    const local = email.split('@')[0] || email;
    return local
        .split(/[.\-_]+/)
        .filter(Boolean)
        .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(' ');
}

function getAvatarUrl(email, size) {
    if (state.customAvatars && state.customAvatars[email]) {
        return state.customAvatars[email];
    }
    return gravatarUrl(email, size);
}

function setCustomAvatar(email, dataUrl) {
    if (!state.customAvatars) state.customAvatars = {};
    state.customAvatars[email] = dataUrl;
    saveState();
    logAudit(`Atualizou a foto de perfil de "${email}"`);
    refreshAllAvatarUI();
}

function refreshAllAvatarUI() {
    renderOnlineUsers(currentUserName);

    const footAvatarEl = document.getElementById('sidebarFootAvatar');
    if (footAvatarEl && currentUserName) {
        footAvatarEl.innerHTML = `<img src="${getAvatarUrl(currentUserName, 68)}" alt="${escapeHtml(currentUserName)}" style="width:100%; height:100%; object-fit:cover; border-radius:inherit;">`;
    }

    const usersModal = document.getElementById('usersModal');
    if (usersModal && usersModal.style.display === 'flex') {
        renderUsersList();
    }
}

function updatePendingApprovalsBadge() {
    const badge = document.getElementById('pendingApprovalsBadge');
    if (!badge) return;
    const isAdmin = getMemberRole(currentUserName) === 'Admin';
    const count = (state.pendingApprovals || []).length + pedidosDeRedefinicaoVisiveis().length;

    if (isAdmin && count > 0) {
        badge.textContent = count;
        badge.style.display = 'inline-flex';
    } else {
        badge.style.display = 'none';
    }
}

// Conta acima dos outros Admins: pedido de redefinição dela não aparece pra eles
const CONTA_MASTER = 'admin@mse.com.br';

function pedidosDeRedefinicaoVisiveis() {
    return (state.passwordResetRequests || []).filter(e => e !== CONTA_MASTER);
}

function renderPasswordResetList() {
    const container = document.getElementById('passwordResetList');
    if (!state.passwordResetRequests) state.passwordResetRequests = [];
    state.mentions = state.mentions || [];

    if (pedidosDeRedefinicaoVisiveis().length === 0) {
        container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhum pedido de redefinição.</p>';
        return;
    }

    container.innerHTML = '';
    pedidosDeRedefinicaoVisiveis().forEach(email => {
        const row = document.createElement('div');
        row.className = 'member-row';
        row.innerHTML = `
            <span class="member-row-name">${escapeHtml(email)}</span>
            <div class="member-row-actions">
                <button type="button" class="btn-secondary" data-action="reset">Redefinir</button>
            </div>
        `;
        row.querySelector('[data-action="reset"]').addEventListener('click', () => {
            authCall('remove', { emails: [email], liberar: true });
            state.passwordResetRequests = state.passwordResetRequests.filter(e => e !== email);
            saveState();
            renderPasswordResetList();
            updatePendingApprovalsBadge();
            logAudit(`Redefiniu a senha de "${email}"`);
            showToast(`Senha de ${email} liberada — a pessoa define uma nova no próximo login.`, 'success');
        });
        container.appendChild(row);
    });
}

function renderPendingApprovalsList() {
    const container = document.getElementById('pendingApprovalsList');
    if (!state.pendingApprovals) state.pendingApprovals = [];

    if (state.pendingApprovals.length === 0) {
        container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma solicitação pendente.</p>';
        return;
    }

    container.innerHTML = '';
    state.pendingApprovals.forEach(email => {
        const row = document.createElement('div');
        row.className = 'member-row';
        row.innerHTML = `
            <span class="member-row-name">${escapeHtml(email)}</span>
            <div class="member-row-actions">
                <button type="button" class="btn-secondary" data-action="approve">Aprovar</button>
                <button type="button" class="remove-row-btn" title="Recusar">&times;</button>
            </div>
        `;
        row.querySelector('[data-action="approve"]').addEventListener('click', () => {
            setMemberRole(email, 'Editor');
            state.pendingApprovals = state.pendingApprovals.filter(e => e !== email);
            saveState();
            renderPendingApprovalsList();
            renderMembersList();
            updatePendingApprovalsBadge();
            renderBoard();
            showToast(`${email} aprovado(a) como Editor.`, 'success');
        });
        row.querySelector('.remove-row-btn').addEventListener('click', () => {
            state.pendingApprovals = state.pendingApprovals.filter(e => e !== email);
            saveState();
            renderPendingApprovalsList();
            updatePendingApprovalsBadge();
            showToast(`Solicitação de ${email} recusada.`);
        });
        container.appendChild(row);
    });
}

function renderMembersList() {
    const list = document.getElementById('membersList');
    const names = Object.keys(state.members).filter(name => name !== BOOTSTRAP_ADMIN_EMAIL || name === currentUserName);

    if (names.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhum membro convidado ainda — quem não estiver aqui só vê o Dashboard, sem acesso ao quadro.</p>';
    } else {
        list.innerHTML = '';
        names.forEach(name => {
            const row = document.createElement('div');
            row.className = 'member-row';
            row.innerHTML = `
                <span class="member-row-name">${escapeHtml(name)}${name === currentUserName ? ' (você)' : ''}</span>
                <div class="member-row-actions">
                    <select class="member-role-select">
                        <option value="Editor">Editor</option>
                        <option value="Admin">Admin</option>
                        <option value="Observador">Observador</option>
                    </select>
                    <button type="button" class="remove-row-btn" title="Remover">&times;</button>
                </div>
            `;
            row.querySelector('.member-role-select').value = state.members[name];
            row.querySelector('.member-role-select').addEventListener('change', (e) => {
                setMemberRole(name, e.target.value);
                if (name === currentUserName) location.reload();
            });
            row.querySelector('.remove-row-btn').addEventListener('click', () => {
                showConfirm(`Remover "${name}" do quadro? Essa pessoa perde o acesso imediatamente (volta a só ver o Dashboard).`, () => {
                    removeMember(name);
                    renderMembersList();
                    if (name === currentUserName) location.reload();
                });
            });
            list.appendChild(row);
        });
    }

    // Visitantes que abriram o quadro (via SSO) mas ainda não foram convidados —
    // hoje eles só enxergam o Dashboard. Um clique aqui já convida com o papel escolhido.
    const visitorsList = document.getElementById('uninvitedVisitorsList');
    if (!visitorsList) return;

    const visitorEmails = Object.keys(state.visitorLog || {}).filter(email => !state.members[email]);

    if (visitorEmails.length === 0) {
        visitorsList.innerHTML = '<p style="color:var(--text-muted); font-size:0.8rem;">Ninguém esperando convite no momento.</p>';
        return;
    }

    visitorsList.innerHTML = '';
    visitorEmails
        .sort((a, b) => state.visitorLog[b] - state.visitorLog[a])
        .forEach(email => {
            const lastSeen = new Date(state.visitorLog[email]).toLocaleDateString('pt-BR');
            const row = document.createElement('div');
            row.className = 'member-row';
            row.innerHTML = `
                <span class="member-row-name">${escapeHtml(email)}<br><span style="color:var(--text-muted); font-size:0.72rem;">Só viu o Dashboard — último acesso ${lastSeen}</span></span>
                <div class="member-row-actions">
                    <select class="invite-visitor-role-select">
                        <option value="Observador">Convidar: Observador</option>
                        <option value="Editor">Convidar: Editor</option>
                        <option value="Admin">Convidar: Admin</option>
                    </select>
                </div>
            `;
            row.querySelector('.invite-visitor-role-select').addEventListener('change', (e) => {
                setMemberRole(email, e.target.value);
                showToast(`${email} convidado como ${e.target.value}!`, 'success');
                renderMembersList();
            });
            visitorsList.appendChild(row);
        });
}

// ==========================================
// DASHBOARD & ANALYTICS
// ==========================================

function computeAnalytics() {
    const activeCards = state.cards.filter(c => !c.archived);
    const total = activeCards.length;
    const doneIds = state.people.filter(p => p.isDone).map(p => p.id);
    const done = activeCards.filter(c => doneIds.includes(c.personId)).length;
    const overdue = activeCards.filter(c => isOverdue(c) && !doneIds.includes(c.personId)).length;

    const avgProgress = total > 0
        ? Math.round(activeCards.reduce((sum, c) => sum + getProgress(c).percent, 0) / total)
        : 0;

    const byPriority = { alta: 0, media: 0, baixa: 0 };
    activeCards.forEach(c => { if (byPriority[c.priority] !== undefined) byPriority[c.priority]++; });

    const byPerson = {};
    state.people.filter(p => !p.isDone).forEach(p => { byPerson[p.name] = 0; });
    activeCards.forEach(c => {
        const person = state.people.find(p => p.id === c.personId);
        if (person && !person.isDone) byPerson[person.name] = (byPerson[person.name] || 0) + 1;
    });

    return { total, done, overdue, avgProgress, byPriority, byPerson };
}

// ==========================================
// RELATÓRIO DE ENTREGAS (Admin) — prazos e produtividade
// ==========================================

let currentReportPeriod = 'day';

// Controla se os campos da tabela "Tarefas por Responsável" são editáveis
// (observação, ocultar tarefa, abrir o card). Dentro do MSE Board normal
// (acessado pela sidebar) sempre é true — só fica false nas páginas
// standalone do Portal, pra visitantes sem permissão de Admin no board.
let canEditDashboard = true;

function getReportDateRange() {
    const fromEl = document.getElementById('reportDateFrom');
    const toEl = document.getElementById('reportDateTo');
    const from = fromEl && fromEl.value ? new Date(fromEl.value + 'T00:00:00').getTime() : null;
    const to = toEl && toEl.value ? new Date(toEl.value + 'T23:59:59').getTime() : null;
    return { from, to };
}

function inReportDateRange(completedAt, range) {
    if (range.from && completedAt < range.from) return false;
    if (range.to && completedAt > range.to) return false;
    return true;
}

function computeDeliveryStats() {
    const range = getReportDateRange();
    // Pessoa escondida sai também dos números do topo: se ela some do ranking
    // mas continua no total, as duas leituras se contradizem na mesma tela.
    const completed = state.cards.filter(c =>
        c.completedAt && inReportDateRange(c.completedAt, range) && !pessoaEstaOculta(c.personId) && entraNosDashboards(c)
    );
    let onTime = 0, late = 0, noDueDate = 0;

    completed.forEach(c => {
        if (!c.dueDate) { noDueDate++; return; }
        const due = new Date(c.dueDate + 'T23:59:59').getTime();
        if (c.completedAt <= due) onTime++; else late++;
    });

    const withDueDate = onTime + late;
    return {
        total: completed.length,
        onTime,
        late,
        noDueDate,
        onTimePct: withDueDate > 0 ? Math.round((onTime / withDueDate) * 100) : 0,
        latePct: withDueDate > 0 ? Math.round((late / withDueDate) * 100) : 0
    };
}

function groupCompletionsByPeriod(period) {
    const completed = state.cards.filter(c => c.completedAt && entraNosDashboards(c) && !pessoaEstaOculta(c.personId));
    const buckets = [];
    const now = new Date();

    if (period === 'day') {
        for (let i = 6; i >= 0; i--) {
            const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
            const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
            const label = start.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
            const count = completed.filter(c => c.completedAt >= start.getTime() && c.completedAt < end.getTime()).length;
            buckets.push({ label, count });
        }
    } else if (period === 'week') {
        for (let i = 7; i >= 0; i--) {
            const ref = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7);
            const start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - ref.getDay());
            const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
            const label = `${String(start.getDate()).padStart(2, '0')}/${String(start.getMonth() + 1).padStart(2, '0')}`;
            const count = completed.filter(c => c.completedAt >= start.getTime() && c.completedAt < end.getTime()).length;
            buckets.push({ label, count });
        }
    } else {
        for (let i = 5; i >= 0; i--) {
            const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
            const label = start.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
            const count = completed.filter(c => c.completedAt >= start.getTime() && c.completedAt < end.getTime()).length;
            buckets.push({ label, count });
        }
    }

    return buckets;
}

// Anel de score circular (0-100%), no padrão do design system MSE Capex Seguro
function dashRing(pct, { size = 46, stroke = 5 } = {}) {
    const r = (size - stroke) / 2 - 1;
    const C = 2 * Math.PI * r;
    const off = C * (1 - Math.max(0, Math.min(1, pct / 100)));
    const color = pct >= 70 ? 'var(--green)' : pct >= 40 ? 'var(--gold)' : 'var(--red)';
    return `<div class="podium-ring" style="width:${size}px;height:${size}px">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
            <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#e7eaef" stroke-width="${stroke}"/>
            <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
                stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${off}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
        </svg>
        <div class="pr-txt"><span class="pr-n">${pct}%</span></div>
    </div>`;
}

function computeDeliveryStatsByPerson() {
    const range = getReportDateRange();
    const completed = state.cards.filter(c => c.completedAt && inReportDateRange(c.completedAt, range));
    const byPerson = {};

    completed.forEach(c => {
        // Pessoa escondida não entra no ranking nem nos pódios
        if (pessoaEstaOculta(c.personId)) return;
        if (!entraNosDashboards(c)) return;
        // Só conta entrega que tinha data final: sem prazo não dá pra dizer se foi no prazo
        if (!c.dueDate) return;

        const person = state.people.find(p => p.id === c.personId);
        const personId = person ? person.id : '__sem_coluna__';
        const isLate = c.dueDate && c.completedAt > new Date(c.dueDate + 'T23:59:59').getTime();
        const hasDueDate = !!c.dueDate;

        if (!byPerson[personId]) {
            byPerson[personId] = {
                total: 0, onTime: 0, late: 0,
                displayName: person ? person.name : 'Sem coluna',
                avatarKey: person ? (person.memberEmail || person.avatarUrl || null) : null
            };
        }
        byPerson[personId].total++;
        if (hasDueDate) {
            if (isLate) byPerson[personId].late++;
            else byPerson[personId].onTime++;
        }
    });

    return Object.entries(byPerson)
        .map(([personId, s]) => {
            const withDueDate = s.onTime + s.late;
            return {
                personId,
                name: s.displayName,
                avatarKey: s.avatarKey,
                total: s.total,
                onTime: s.onTime,
                late: s.late,
                onTimePct: withDueDate > 0 ? Math.round((s.onTime / withDueDate) * 100) : null
            };
        })
        .sort((a, b) => {
            // Quem tem % calculado vem primeiro, do melhor pro pior. Sem prazo definido fica por último.
            if (a.onTimePct === null && b.onTimePct === null) return b.total - a.total;
            if (a.onTimePct === null) return 1;
            if (b.onTimePct === null) return -1;
            return b.onTimePct - a.onTimePct;
        });
}

function exportDeliveryReportCsv() {
    const stats = computeDeliveryStats();
    const byPerson = computeDeliveryStatsByPerson();
    const buckets = groupCompletionsByPeriod(currentReportPeriod);

    let csv = 'Relatório de Entregas - MSE Board\n\n';
    csv += 'Resumo Geral\n';
    csv += `Total Concluídos;${stats.total}\n`;
    csv += `No Prazo (%);${stats.onTimePct}\n`;
    csv += `Atrasados (%);${stats.latePct}\n\n`;

    csv += 'Concluídos por Período\n';
    csv += 'Período;Quantidade\n';
    buckets.forEach(b => { csv += `${b.label};${b.count}\n`; });
    csv += '\n';

    csv += 'Desempenho por Pessoa\n';
    csv += 'Nome;Concluídos;No Prazo;Atrasados;% No Prazo\n';
    byPerson.forEach(p => {
        csv += `${p.name};${p.total};${p.onTime};${p.late};${p.onTimePct === null ? 'sem prazo' : p.onTimePct + '%'}\n`;
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `relatorio-entregas-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
}

function renderDeliveryReport() {
    const hiddenTasksLinkEl = document.getElementById('showHiddenDashboardTasksBtn');
    if (hiddenTasksLinkEl) hiddenTasksLinkEl.style.display = canEditDashboard ? 'inline-block' : 'none';

    const stats = computeDeliveryStats();
    document.getElementById('reportTotalDone').textContent = stats.total;
    document.getElementById('reportOnTimePct').textContent = `${stats.onTimePct}%`;
    document.getElementById('reportLatePct').textContent = `${stats.latePct}%`;

    const range = getReportDateRange();
    const noteEl = document.getElementById('reportPeriodNote');
    if (range.from || range.to) {
        const fromLabel = range.from ? new Date(range.from).toLocaleDateString('pt-BR') : '…';
        const toLabel = range.to ? new Date(range.to).toLocaleDateString('pt-BR') : '…';
        noteEl.textContent = `Entregas de ${fromLabel} até ${toLabel}`;
    } else {
        noteEl.textContent = 'Todas as entregas registradas';
    }

    const buckets = groupCompletionsByPeriod(currentReportPeriod);
    const max = Math.max(1, ...buckets.map(b => b.count));

    // Uma série só, então uma cor só — e rótulo apenas onde há valor, pra não
    // encher a coluna de zeros sem informação.
    const rows = buckets.map(b => `
        <div class="chart-row${b.count === 0 ? ' is-zero' : ''}">
            <span class="chart-row-label">${escapeHtml(b.label)}</span>
            <div class="chart-row-track"><div class="chart-row-fill" style="width:${(b.count / max) * 100}%"></div></div>
            <span class="chart-row-count">${b.count === 0 ? '' : b.count}</span>
        </div>
    `).join('');

    document.getElementById('reportChart').innerHTML = rows;

    // ---------- Ranking em tabela, com foto de perfil ----------
    const byPerson = computeDeliveryStatsByPerson();
    const tableBody = document.getElementById('reportByPerson');

    // ---------- Pódios: Mais Pontuais / Mais Atrasos ----------
    const withPct = byPerson.filter(p => p.onTimePct !== null);

    // Um destaque de cada lado, não os três primeiros: a tabela logo abaixo já
    // é o ranking completo e ordenado, então repetir três nomes aqui era a
    // mesma informação duas vezes — e era boa parte do excesso de cor da tela.
    const melhor = [...withPct].sort((a, b) => b.onTimePct - a.onTimePct)[0];
    const pior = [...withPct].sort((a, b) => a.onTimePct - b.onTimePct)[0];

    function buildPodiumEntry(p, isWorst) {
        if (!p) return '<div class="dashboard-podium-empty">Sem dados no período</div>';

        const avatarSrc = p.avatarKey
            ? (p.avatarKey.includes('@') ? getAvatarUrl(p.avatarKey, 64) : p.avatarKey)
            : null;
        const avatarHtml = avatarSrc
            ? `<img src="${escapeHtml(avatarSrc)}" class="podium-entry-avatar" alt="">`
            : `<span class="podium-entry-avatar podium-entry-avatar-fallback">${getInitials(p.name)}</span>`;

        const total = p.onTime + p.late;
        const sub = isWorst
            ? `${p.late} atrasada${p.late > 1 ? 's' : ''} de ${total}`
            : `${p.onTime} de ${total} no prazo`;

        return `
            <div class="podium-entry">
                ${avatarHtml}
                <div class="podium-entry-info">
                    <div class="podium-entry-name">${escapeHtml(p.name)}</div>
                    <div class="podium-entry-sub">${sub}</div>
                </div>
                <div class="podium-entry-pct${isWorst ? ' is-late' : ''}">${p.onTimePct}%</div>
            </div>
        `;
    }

    const podiumBestEl = document.getElementById('reportPodiumBest');
    const podiumWorstEl = document.getElementById('reportPodiumWorst');

    if (podiumBestEl) podiumBestEl.innerHTML = buildPodiumEntry(melhor, false);
    if (podiumWorstEl) podiumWorstEl.innerHTML = buildPodiumEntry(pior, true);

    if (byPerson.length === 0) {
        tableBody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:1.5rem; font-family:var(--font-mono);">AINDA NÃO HÁ ENTREGAS COM DATA FINAL E RESPONSÁVEL ATRIBUÍDO NESSE PERÍODO.</td></tr>`;
    } else {
        tableBody.innerHTML = byPerson.map((p, idx) => {
            const semDados = p.onTimePct === null;
            const pctLabel = semDados ? '—' : `${p.onTimePct}%`;
            const onTimeWidth = semDados ? 0 : p.onTimePct;
            const lateWidth = semDados ? 0 : (100 - p.onTimePct);

            const avatarSrc = p.avatarKey
                ? (p.avatarKey.includes('@') ? getAvatarUrl(p.avatarKey, 60) : p.avatarKey)
                : null;
            const avatarHtml = avatarSrc
                ? `<img src="${escapeHtml(avatarSrc)}" class="dash-table-avatar" alt="">`
                : `<span class="dash-table-avatar dash-table-avatar-fallback">${getInitials(p.name)}</span>`;

            // A barra é o visual principal da linha, então ela é quem leva a
            // cor. Número de posição, contagens e a % ficam em tinta neutra:
            // pintar tudo fazia sete cores competirem na mesma linha e
            // nenhuma significar coisa alguma.
            return `
                <tr>
                    <td><span class="dash-rank-badge">${idx + 1}</span></td>
                    <td>
                        <div class="dash-person-cell">
                            ${avatarHtml}
                            <span>${escapeHtml(p.name)}</span>
                        </div>
                    </td>
                    <td class="dash-num">${p.onTime}</td>
                    <td class="dash-num">${p.late}</td>
                    <td class="dash-num dash-num-total">${p.total}</td>
                    <td>
                        <div class="dash-proportion-bar" title="${p.onTime} no prazo · ${p.late} atrasada(s)">
                            <div class="dash-proportion-ontime" style="width:${onTimeWidth}%;"></div>
                            <div class="dash-proportion-late" style="width:${lateWidth}%;"></div>
                        </div>
                    </td>
                    <td><span class="dash-pct-label${semDados ? ' is-empty' : ''}">${pctLabel}</span></td>
                </tr>
            `;
        }).join('');
    }

    // ---------- Tarefas por pessoa, em formato de planilha (todas as raias) ----------
    const activeContainer = document.getElementById('reportActiveTasksByPerson');

    // Esta tabela só existe no Dashboard de Entregas. A página de Estatísticas
    // chama a MESMA função (pelos pódios, ranking e gráfico) mas não tem a
    // tabela — e, sem esta saída, o código abaixo escrevia num elemento nulo,
    // estourava, e a inicialização da página parava ali: os botões ligados
    // DEPOIS (período, datas, Exportar CSV e Imprimir/Salvar PDF) nunca
    // recebiam o clique. O sintoma era "clico e não acontece nada".
    if (!activeContainer) return;

    // A coluna "Particular" só existe no quadro de Planejamento. Nos outros,
    // ela é escondida por inteiro (cabeçalho + células) pra não sobrar uma
    // coluna vazia na planilha.
    const mostrarColunaParticular = QUADRO_COMO_PLANEJAMENTO;
    const totalColunas = mostrarColunaParticular ? 9 : 8;
    const cabecalhoParticular = document.getElementById('dashPrivateHeader');
    if (cabecalhoParticular) cabecalhoParticular.style.display = mostrarColunaParticular ? '' : 'none';

    const byColumn = {};
    const laneLabels = { afazer: 'A Fazer', todo: 'Fazendo', testing: 'Em Teste', paused: 'Pausado', done: 'Concluída' };

    // Filtros da tabela (busca por texto, pessoa, raia)
    const taskSearchTerm = (document.getElementById('taskSearchInput')?.value || '').toLowerCase().trim();
    const taskFilterPersonId = document.getElementById('taskFilterPerson')?.value || '';
    const taskFilterLane = document.getElementById('taskFilterLane')?.value || '';

    // Popula o dropdown de pessoas (só na primeira vez / se mudou)
    const personFilterSelect = document.getElementById('taskFilterPerson');
    if (personFilterSelect) {
        const currentValue = personFilterSelect.value;
        const peopleWithCards = [...new Set(state.cards.filter(c => !c.archived).map(c => c.personId))]
            .map(pid => state.people.find(p => p.id === pid))
            .filter(Boolean)
            .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
        personFilterSelect.innerHTML = '<option value="">Todas</option>' +
            peopleWithCards.map(p => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('');
        if ([...personFilterSelect.options].some(o => o.value === currentValue)) {
            personFilterSelect.value = currentValue;
        }
    }

    state.cards.filter(c => !c.archived && !c.hiddenFromDashboard).forEach(card => {
        const person = state.people.find(p => p.id === card.personId);
        const personId = person ? person.id : '__sem_coluna__';

        // Pessoas escondidas por quem está olhando somem de todas as telas
        if (pessoaEstaOculta(card.personId)) return;

        // Esta tabela mostra só o que ainda está em andamento: A Fazer,
        // Fazendo, Em Teste e Pausado. Tarefa concluída sai daqui.
        //
        // São DOIS jeitos de estar concluída, e os dois precisam ser cobertos:
        // a raia "Concluída" dentro da coluna da pessoa (status === 'done') e
        // a aba de "Concluído", que é uma coluna à parte (person.isDone).
        //
        // Os números de entregas (pódios, ranking, gráfico e a página de
        // Estatísticas) NÃO passam por aqui — continuam contando as
        // concluídas normalmente, que é o propósito deles.
        if ((card.status || 'todo') === 'done') return;
        if (person && person.isDone) return;

        // Aplica os filtros — pula o cartão se não bater
        if (taskFilterPersonId && personId !== taskFilterPersonId) return;
        if (taskFilterLane && (card.status || 'todo') !== taskFilterLane) return;
        if (taskSearchTerm) {
            const haystack = `${card.title} ${person ? person.name : ''}`.toLowerCase();
            if (!haystack.includes(taskSearchTerm)) return;
        }

        if (!byColumn[personId]) {
            byColumn[personId] = {
                displayName: person ? person.name : 'Sem coluna',
                cards: []
            };
        }
        byColumn[personId].cards.push(card);
    });

    const columnIds = Object.keys(byColumn).sort((a, b) => {
        if (a === '__sem_coluna__') return 1;
        if (b === '__sem_coluna__') return -1;
        return byColumn[a].displayName.localeCompare(byColumn[b].displayName, 'pt-BR');
    });

    if (columnIds.length === 0) {
        activeContainer.innerHTML = `<tr><td colspan="${totalColunas}" style="text-align:center; color:var(--text-muted); padding:1.5rem; font-family:var(--font-mono);">NENHUMA TAREFA ENCONTRADA COM ESSE FILTRO.</td></tr>`;
        return;
    }

    activeContainer.innerHTML = columnIds.map(personId => {
        const group = byColumn[personId];
        // Ordem de leitura da tabela: Fazendo, A Fazer, Em Teste, Pausado —
        // a mesma do relatório (RELATORIO_STATUS). Dentro de cada status, o
        // que vence antes vem na frente. Antes era ordem alfabética por
        // título, que não dizia nada sobre o que precisa de atenção hoje.
        const ordemStatus = { todo: 0, afazer: 1, testing: 2, paused: 3, done: 4 };
        const cards = group.cards.sort((a, b) => {
            const sa = ordemStatus[a.status || 'todo'] ?? 9;
            const sb = ordemStatus[b.status || 'todo'] ?? 9;
            if (sa !== sb) return sa - sb;

            // Prazo mais próximo primeiro; sem prazo vai pro fim do grupo
            // (sem prazo não é urgente, é indefinido).
            const pa = a.dueDate || '';
            const pb = b.dueDate || '';
            if (pa && pb && pa !== pb) return pa.localeCompare(pb);
            if (pa && !pb) return -1;
            if (!pa && pb) return 1;

            return (a.title || '').localeCompare(b.title || '', 'pt-BR');
        });

        // Botão de tirar a pessoa da visão — mesma regra e mesma lista das
        // outras telas. Só aparece pra Admin e pra conta liberada.
        const olho = (podeEsconderPessoasDaPendencia() && personId !== '__sem_coluna__')
            ? `<button type="button" class="dash-ocultar-pessoa" data-ocultar-pessoa="${escapeHtml(personId)}"
                       title="Tirar ${escapeHtml(group.displayName)} da sua visão (as tarefas continuam no quadro)">
                   <i class="fa-solid fa-eye-slash"></i>
               </button>`
            : '';

        const personHeaderRow = `
            <tr class="dash-person-group-row">
                <td colspan="${totalColunas}">
                    ${escapeHtml(group.displayName)}
                    <span class="dash-person-group-count">${cards.length} tarefa${cards.length > 1 ? 's' : ''}</span>
                    ${olho}
                </td>
            </tr>
        `;

        const taskRows = cards.map(c => {
            const progress = getProgress(c);
            const startLabel = c.startDate ? formatDateBR(c.startDate) : (c.createdAt ? new Date(c.createdAt).toLocaleDateString('pt-BR') : '—');
            const endLabel = c.dueDate ? formatDateBR(c.dueDate) : 'sem prazo';
            const laneLabel = laneLabels[c.status || 'todo'] || 'Fazendo';

            let barColor;
            if (c.status === 'done') barColor = 'var(--green)';
            // Atrasada usa o mesmo laranja do resto dos dashboards
            // (--est-late), pra "atrasado" ter uma cor só em todas as telas.
            else if (c.dueDate && isOverdue(c)) barColor = 'var(--est-late)';
            else if (c.dueDate && isDueSoon(c)) barColor = 'var(--gold)';
            else barColor = 'var(--accent)';

            return `
                <tr class="dash-task-row" ${canEditDashboard && document.getElementById('viewCardModal') ? `onclick="document.getElementById('deliveryReportModal').style.display='none'; openViewModal('${c.id}')"` : ''}>
                    <td class="dash-task-title-cell">${escapeHtml(c.title)}</td>
                    <td><span class="dash-lane-tag dash-lane-${c.status || 'todo'}">${laneLabel}</span></td>
                    <td class="dash-mono-cell">${startLabel}</td>
                    <td class="dash-mono-cell">${endLabel}</td>
                    <td class="dash-mono-cell">${progress.percent}%</td>
                    <td>
                        <div class="dash-task-progress-track dash-table-progress-track">
                            <div class="dash-task-progress-fill" style="width:${progress.percent}%; background:${barColor};"></div>
                        </div>
                    </td>
                    <td class="dash-obs-cell">
                        ${canEditDashboard
                            ? `<textarea class="dash-obs-box" placeholder="Escrever observação..." onclick="event.stopPropagation()" onblur="saveDashboardObservation('${c.id}', this.value)">${escapeHtml(c.observacao || '')}</textarea>`
                            : `<div class="dash-obs-readonly">${escapeHtml(c.observacao || '—')}</div>`}
                    </td>
                    ${mostrarColunaParticular ? `<td class="dash-private-cell" onclick="event.stopPropagation()">${buildPrivateCommentCell(c)}</td>` : ''}
                    <td onclick="event.stopPropagation()">
                        ${canEditDashboard ? `
                        <button type="button" class="dash-hide-task-btn" title="Remover só do Dashboard (a tarefa continua no quadro normal)" onclick="hideCardFromDashboard('${c.id}')">
                            <i class="fa-solid fa-eye-slash"></i>
                        </button>
                        ` : ''}
                    </td>
                </tr>
            `;
        }).join('');

        return personHeaderRow + taskRows;
    }).join('');

    activeContainer.querySelectorAll('[data-ocultar-pessoa]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            esconderPessoaDeTodasAsTelas(btn.dataset.ocultarPessoa);
        });
    });

    renderListaDePessoasOcultas();
}

// Faixa com quem foi escondido, pra poder trazer de volta. Sem ela, esconder
// é um caminho sem volta: a pessoa some e não há de onde recuperá-la.
function renderListaDePessoasOcultas() {
    const box = document.getElementById('dashPessoasOcultas');
    if (!box) return;

    if (!podeEsconderPessoasDaPendencia() || pendenciasPessoasOcultas.size === 0) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }

    box.style.display = 'flex';
    box.innerHTML = `
        <span class="dash-ocultos-label">Fora da sua visão (só sua):</span>
        ${[...pendenciasPessoasOcultas].map(id => `
            <button type="button" class="pend-oculto-chip" data-mostrar-pessoa="${escapeHtml(id)}" title="Trazer de volta">
                <i class="fa-solid fa-eye"></i>${escapeHtml(nomeDaPessoaDaPendencia(id))}
            </button>
        `).join('')}
    `;
    box.querySelectorAll('[data-mostrar-pessoa]').forEach(btn => {
        btn.addEventListener('click', () => mostrarPessoaDeTodasAsTelas(btn.dataset.mostrarPessoa));
    });
}

// Esconder/mostrar valendo em qualquer uma das telas soltas: a lista é uma
// só, então a tela certa é redesenhada conforme o que existir na página.
function esconderPessoaDeTodasAsTelas(personId) {
    pendenciasPessoasOcultas.add(personId);
    if (typeof pendenciasPersonFilter !== 'undefined' && pendenciasPersonFilter === personId) {
        pendenciasPersonFilter = '';
    }
    salvarPessoasOcultasDaPendencia();
    redesenharTelaAtual();
    showToast(`${nomeDaPessoaDaPendencia(personId)} saiu da sua visão. As tarefas continuam no quadro.`, 'success');
}

function mostrarPessoaDeTodasAsTelas(personId) {
    pendenciasPessoasOcultas.delete(personId);
    salvarPessoasOcultasDaPendencia();
    redesenharTelaAtual();
}

function redesenharTelaAtual() {
    if (document.getElementById('pendBoard')) renderPendencias();
    if (document.getElementById('relatorioConteudo')) renderPaginaDoRelatorio();
    if (document.getElementById('reportByPerson')) renderDeliveryReport();
}

// Célula "Particular" da tabela do Dashboard.
//
// Quem vê o botão:
//   - Admin do Planejamento: sempre (é quem pode escrever).
//   - Qualquer outra pessoa: só se existir comentário endereçado A ELA nessa
//     tarefa — aí é leitura, sem poder responder nem ver o dos outros.
// Fora do Planejamento a célula fica vazia.
function buildPrivateCommentCell(card) {
    if (!QUADRO_COMO_PLANEJAMENTO) return '';

    const visiveis = getComentariosParticularesVisiveis(card.id);
    const podeEscrever = podeEscreverComentarioParticular();
    if (!podeEscrever && visiveis.length === 0) return '';

    // Usa a mesma regra do sino (naoLidaPorMim), pra Admin também ver
    // destacada a tarefa em que a pessoa respondeu.
    const naoLidos = visiveis.filter(naoLidaPorMim).length;
    const titulo = podeEscrever
        ? 'Conversa particular (só os Admins e a pessoa do assunto veem)'
        : 'Conversa particular sobre esta tarefa — clique para responder';

    return `
        <button type="button" class="dash-private-btn${naoLidos > 0 ? ' has-unread' : ''}" title="${titulo}"
                onclick="openPrivateCommentModal('${card.id}')">
            <i class="fa-solid fa-user-lock"></i>
            ${visiveis.length > 0 ? `<span class="dash-private-count">${visiveis.length}</span>` : ''}
        </button>
    `;
}

// Remove uma tarefa só da visualização do Dashboard de Entregas — ela
// continua existindo normalmente no quadro principal, só não aparece mais
// nessa tabela específica.
function hideCardFromDashboard(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    showConfirm(`Remover "${card.title}" do Dashboard? Ela continua normal no quadro, só não aparece mais aqui.`, () => {
        card.hiddenFromDashboard = true;
        persistCard(card);
        renderDeliveryReport();
    });
}

// Mostra/esconde o painel com as tarefas que foram removidas só do
// Dashboard, permitindo trazer de volta (desfazer) a qualquer momento.
function renderHiddenDashboardTasks() {
    const panel = document.getElementById('hiddenDashboardTasksPanel');
    const isOpen = panel.style.display !== 'none';

    if (isOpen) {
        panel.style.display = 'none';
        return;
    }

    fillHiddenDashboardTasksPanel();
    panel.style.display = 'block';
}

function fillHiddenDashboardTasksPanel() {
    const panel = document.getElementById('hiddenDashboardTasksPanel');
    const hiddenCards = state.cards.filter(c => c.hiddenFromDashboard && !c.archived);

    if (hiddenCards.length === 0) {
        panel.innerHTML = `<div class="dsg-hidden-tasks-empty">Nenhuma tarefa oculta do Dashboard no momento.</div>`;
    } else {
        panel.innerHTML = hiddenCards.map(c => `
            <div class="dsg-hidden-task-row">
                <span>${escapeHtml(c.title)}</span>
                <button type="button" class="dsg-restore-task-btn" onclick="restoreCardToDashboard('${c.id}')">
                    <i class="fa-solid fa-rotate-left"></i> Restaurar no Dashboard
                </button>
            </div>
        `).join('');
    }
}

function restoreCardToDashboard(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.hiddenFromDashboard = false;
    persistCard(card);
    renderDeliveryReport();
    fillHiddenDashboardTasksPanel();
}

function saveDashboardObservation(cardId, value) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    if (card.observacao === value) return; // nada mudou, evita salvar à toa
    card.observacao = value;
    persistCard(card);
    showToast('Observação salva!', 'success');
}

function renderAnalytics() {
    const stats = computeAnalytics();
    const container = document.getElementById('analyticsContent');

    const maxPriority = Math.max(1, ...Object.values(stats.byPriority));
    const maxPerson = Math.max(1, ...Object.values(stats.byPerson));

    const priorityRows = Object.entries(stats.byPriority).map(([key, count]) => {
        const label = { alta: 'Alta', media: 'Média', baixa: 'Baixa' }[key];
        return `
            <div class="chart-row">
                <span class="chart-row-label">${label}</span>
                <div class="chart-row-track"><div class="chart-row-fill" style="width:${(count / maxPriority) * 100}%"></div></div>
                <span class="chart-row-count">${count}</span>
            </div>
        `;
    }).join('');

    const personRows = Object.entries(stats.byPerson).map(([name, count]) => `
        <div class="chart-row">
            <span class="chart-row-label">${escapeHtml(name)}</span>
            <div class="chart-row-track"><div class="chart-row-fill" style="width:${(count / maxPerson) * 100}%"></div></div>
            <span class="chart-row-count">${count}</span>
        </div>
    `).join('');

    container.innerHTML = `
        <div class="stats-grid">
            <div class="stat-card"><div class="stat-value">${stats.total}</div><div class="stat-label">Tarefas ativas</div></div>
            <div class="stat-card"><div class="stat-value">${stats.done}</div><div class="stat-label">Concluídos</div></div>
            <div class="stat-card"><div class="stat-value">${stats.overdue}</div><div class="stat-label">Atrasados</div></div>
            <div class="stat-card"><div class="stat-value">${stats.avgProgress}%</div><div class="stat-label">Progresso médio</div></div>
        </div>
        <div class="chart-section">
            <h4>Por Prioridade</h4>
            ${priorityRows}
        </div>
        <div class="chart-section">
            <h4>Por Pessoa</h4>
            ${personRows || '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma pessoa cadastrada ainda.</p>'}
        </div>
    `;
}

// ==========================================
// TEMA (CLARO / ESCURO)
// ==========================================

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(`mse_theme_${currentUserName}`, theme);
}

function markCurrentThemeButton() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    document.querySelectorAll('.theme-option-btn').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.themeChoice === current);
    });
}

// ==========================================
// APARÊNCIA PERSONALIZÁVEL (cor, cantos, densidade, textura)
// ==========================================

function darkenHex(hex, amount) {
    const num = parseInt(hex.replace('#', ''), 16);
    let r = Math.max(0, (num >> 16) - amount);
    let g = Math.max(0, ((num >> 8) & 0x00FF) - amount);
    let b = Math.max(0, (num & 0x0000FF) - amount);
    return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

function applyAccentColor(hex, persist) {
    document.documentElement.style.setProperty('--accent', hex);
    document.documentElement.style.setProperty('--accent-hover', darkenHex(hex, 32));
    if (persist !== false) localStorage.setItem(`mse_accent_${currentUserName}`, hex);
}

const CORNER_PRESETS = {
    sharp: { s: '2px', m: '4px', l: '6px' },
    soft: { s: '6px', m: '10px', l: '16px' },
    round: { s: '10px', m: '16px', l: '24px' }
};

function applyCorners(preset, persist) {
    const p = CORNER_PRESETS[preset] || CORNER_PRESETS.soft;
    document.documentElement.style.setProperty('--radius-s', p.s);
    document.documentElement.style.setProperty('--radius-m', p.m);
    document.documentElement.style.setProperty('--radius-l', p.l);
    if (persist !== false) localStorage.setItem(`mse_corners_${currentUserName}`, preset);
    document.querySelectorAll('.corner-option-btn').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.corners === preset);
    });
}

const DENSITY_PRESETS = {
    compact: { cardPad: '0.6rem', colPad: '0.7rem', gap: '0.6rem' },
    cozy: { cardPad: '0.9rem', colPad: '1rem', gap: '0.9rem' },
    spacious: { cardPad: '1.3rem', colPad: '1.4rem', gap: '1.3rem' }
};

function applyDensity(preset, persist) {
    const p = DENSITY_PRESETS[preset] || DENSITY_PRESETS.cozy;
    document.documentElement.style.setProperty('--density-card-pad', p.cardPad);
    document.documentElement.style.setProperty('--density-col-pad', p.colPad);
    document.documentElement.style.setProperty('--density-gap', p.gap);
    if (persist !== false) localStorage.setItem(`mse_density_${currentUserName}`, preset);
    document.querySelectorAll('.density-option-btn').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.density === preset);
    });
}

function applyGrain(on, persist) {
    document.body.classList.toggle('grain-on', on);
    if (persist !== false) localStorage.setItem(`mse_grain_${currentUserName}`, on ? '1' : '0');
}

function loadAppearancePrefs() {
    applyAccentColor(localStorage.getItem(`mse_accent_${currentUserName}`) || '#F02A2B', false);
    applyCorners(localStorage.getItem(`mse_corners_${currentUserName}`) || 'soft', false);
    applyDensity(localStorage.getItem(`mse_density_${currentUserName}`) || 'cozy', false);
    applyGrain(localStorage.getItem(`mse_grain_${currentUserName}`) === '1', false);
}

function markCurrentAccentSwatch() {
    const current = (localStorage.getItem(`mse_accent_${currentUserName}`) || '#F02A2B').toLowerCase();
    document.querySelectorAll('.accent-swatch[data-accent]').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.accent.toLowerCase() === current);
    });
}

function openPreferencesModal() {
    markCurrentThemeButton();
    markCurrentAccentSwatch();
    document.querySelectorAll('.corner-option-btn').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.corners === (localStorage.getItem(`mse_corners_${currentUserName}`) || 'soft'));
    });
    document.querySelectorAll('.density-option-btn').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.density === (localStorage.getItem(`mse_density_${currentUserName}`) || 'cozy'));
    });
    document.getElementById('grainToggle').checked = localStorage.getItem(`mse_grain_${currentUserName}`) === '1';
    const notifPref = localStorage.getItem(`mse_notifications_${currentUserName}`);
    document.getElementById('notificationsToggle').checked = notifPref !== '0';
    document.getElementById('preferencesModal').style.display = 'flex';
}

// ==========================================
// VISUALIZAÇÕES DO QUADRO
// ==========================================

function openViewsModal() {
    document.querySelectorAll('.view-option-btn').forEach(btn => {
        btn.classList.toggle('is-current', btn.dataset.view === currentView);
    });
    document.getElementById('viewsModal').style.display = 'flex';
}

// ==========================================
// MODO APRESENTAÇÃO
// ==========================================

function enterPresentationMode() {
    document.body.classList.add('presentation-mode');
    document.getElementById('exitPresentationBtn').style.display = 'block';
}

function exitPresentationMode() {
    document.body.classList.remove('presentation-mode');
    document.getElementById('exitPresentationBtn').style.display = 'none';
}

let customFieldIdCounter = 0;

function addCustomField(name, type) {
    customFieldIdCounter++;
    const id = `field_${Date.now()}_${customFieldIdCounter}`;
    state.customFields.push({ id, name, type });
    saveState();
    logAudit(`Criou o campo personalizado "${name}"`);
}

function removeCustomField(id) {
    const field = state.customFields.find(f => f.id === id);
    state.customFields = state.customFields.filter(f => f.id !== id);
    state.cards.forEach(c => { if (c.customValues) delete c.customValues[id]; });
    saveState();
    if (field) logAudit(`Removeu o campo personalizado "${field.name}"`);
}

function renderFieldsList() {
    const list = document.getElementById('fieldsList');
    if (state.customFields.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhum campo personalizado ainda.</p>';
        return;
    }

    const typeLabels = { texto: 'Texto', numero: 'Número', moeda: 'Moeda (R$)', data: 'Data' };

    list.innerHTML = '';
    state.customFields.forEach(field => {
        const row = document.createElement('div');
        row.className = 'field-row';
        row.innerHTML = `
            <span>
                <span class="field-row-name">${escapeHtml(field.name)}</span><br>
                <span class="field-row-type">${typeLabels[field.type] || field.type}</span>
            </span>
            <div class="field-row-actions">
                <button type="button" class="remove-row-btn" title="Remover">&times;</button>
            </div>
        `;
        row.querySelector('.remove-row-btn').addEventListener('click', () => {
            removeCustomField(field.id);
            renderFieldsList();
        });
        list.appendChild(row);
    });
}

function renderCustomFieldsInputs(existingValues) {
    const container = document.getElementById('customFieldsContainer');
    if (!container) return;
    existingValues = existingValues || {};

    if (state.customFields.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = state.customFields.map(field => {
        const inputType = field.type === 'data' ? 'date' : (field.type === 'numero' || field.type === 'moeda') ? 'number' : 'text';
        const value = existingValues[field.id] || '';
        const label = field.type === 'moeda' ? `${field.name} (R$)` : field.name;
        return `
            <div class="input-group">
                <label>${escapeHtml(label)}</label>
                <input type="${inputType}" class="custom-field-input" data-field-id="${field.id}" value="${escapeHtml(String(value))}" step="${field.type === 'moeda' ? '0.01' : '1'}">
            </div>
        `;
    }).join('');
}

function readCustomFieldValues() {
    const values = {};
    document.querySelectorAll('.custom-field-input').forEach(input => {
        if (input.value !== '') values[input.dataset.fieldId] = input.value;
    });
    return values;
}

function fireWebhook(event, payload) {
    const url = localStorage.getItem('mse_webhook_url');
    if (!url) return;

    fetch(url, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event, ...payload, timestamp: new Date().toISOString() })
    }).catch(() => {
        logError(
            'Falha ao enviar webhook',
            'Verifique se a URL do webhook em Integrações e Webhooks está correta e se o serviço de destino está no ar.'
        );
    });
}

// ==========================================
// FUNDO PERSONALIZÁVEL DO QUADRO
// ==========================================

const GRADIENT_PRESETS = [
    { name: 'Puro (padrão)', css: '#FAF8F5' },
    { name: 'Vermelho Suave', css: 'linear-gradient(135deg, #FAF8F5 0%, #F3D9D5 100%)' },
    { name: 'Dourado Sutil', css: 'linear-gradient(135deg, #FAF8F5 0%, #F0E4C8 100%)' },
    { name: 'Mármore', css: 'linear-gradient(135deg, #FDFCFA 0%, #EDEAE3 50%, #F5F1E8 100%)' },
    { name: 'Champagne', css: 'linear-gradient(135deg, #FAF8F5 0%, #E9DCC3 100%)' },
    { name: 'Carvão Suave', css: 'linear-gradient(135deg, #FAF8F5 0%, #DCD6CC 100%)' },
    { name: 'Aurora Vermelha', css: 'radial-gradient(circle at top right, #F9DAD8 0%, #FAF8F5 60%)' },
    { name: 'Vermelho Profundo', css: 'linear-gradient(160deg, #FAF8F5 0%, #ECC0BC 55%, #F02A2B 150%)' }
];

function renderGradientPresets() {
    const container = document.getElementById('gradientPresets');
    container.innerHTML = '';
    GRADIENT_PRESETS.forEach(preset => {
        const swatch = document.createElement('div');
        swatch.className = 'gradient-swatch';
        swatch.style.background = preset.css;
        swatch.title = preset.name;
        swatch.addEventListener('click', () => {
            setBoardBackground('gradient', preset.css);
            document.getElementById('settingsModal').style.display = 'none';
            showToast('Fundo atualizado com sucesso!', 'success');
        });
        container.appendChild(swatch);
    });
}

function setBoardBackground(type, value) {
    try {
        localStorage.setItem(`mse_board_bg_${currentUserName}`, JSON.stringify({ type, value }));
    } catch (err) {
        console.error('Falha ao salvar o fundo (provavelmente arquivo grande demais):', err);
        return false;
    }
    applyBoardBackground();
    return true;
}

function applyBoardBackground() {
    const saved = localStorage.getItem(`mse_board_bg_${currentUserName}`);
    if (!saved) {
        document.body.style.background = '';
        return;
    }
    const bg = JSON.parse(saved);
    if (bg.type === 'gradient') {
        document.body.style.background = bg.value;
        document.body.style.backgroundAttachment = 'fixed';
    } else if (bg.type === 'image') {
        document.body.style.background = `linear-gradient(rgba(250,248,245,0.55), rgba(250,248,245,0.55)), url('${bg.value}') center/cover fixed`;
    }
}

// ==========================================
// BACKUP & EXPORTAÇÃO DE DADOS
// ==========================================

// ==========================================
// BACKUP NO SERVIDOR
// ==========================================

async function fetchBackupsList() {
    try {
        const res = await apiFetch(`${API_BASE}/list_backups.php`);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return await res.json();
    } catch (err) {
        console.error('Falha ao listar backups:', err);
        return null;
    }
}

async function renderBackupsList() {
    const container = document.getElementById('backupsList');
    container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Carregando...</p>';

    const backups = await fetchBackupsList();
    if (backups === null) {
        container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Não foi possível carregar a lista de backups.</p>';
        return;
    }
    if (backups.length === 0) {
        container.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhum backup ainda. Clique em "Criar Backup Agora".</p>';
        return;
    }

    container.innerHTML = backups.map(b => `
        <div class="member-row">
            <span class="member-row-name">${escapeHtml(b.filename)}<br><span style="color:var(--text-muted); font-size:0.72rem;">${b.date} — ${b.sizeKb} KB</span></span>
            <button type="button" class="btn-secondary restore-backup-btn" data-filename="${escapeHtml(b.filename)}">Restaurar</button>
        </div>
    `).join('');

    container.querySelectorAll('.restore-backup-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const filename = btn.dataset.filename;
            showConfirm(`Restaurar "${filename}"? Isso vai SOBRESCREVER todos os dados atuais do quadro (tarefas, pessoas, membros). Essa ação não pode ser desfeita.`, async () => {
                showToast('Restaurando backup...');
                const res = await apiCall('restore_backup.php', { filename });
                if (res && res.success) {
                    showToast('Backup restaurado! Recarregando a página...', 'success');
                    setTimeout(() => location.reload(), 1500);
                } else {
                    showToast('Falha ao restaurar backup. Veja a Central de Erros.');
                }
            });
        });
    });
}

// ==========================================
// IMPORTAR DO TRELLO
// ==========================================

async function importFromTrello(trelloData, includeArchived, progressEl) {
    if (!trelloData.lists || !trelloData.cards) {
        progressEl.textContent = 'Esse arquivo não parece ser um export de quadro do Trello (faltam "lists" e "cards").';
        return;
    }

    const lists = trelloData.lists.filter(l => includeArchived || !l.closed);
    const listIdToPersonId = {};

    progressEl.textContent = `Criando ${lists.length} coluna(s)...`;

    for (const list of lists) {
        const newPersonId = addPerson(list.name || 'Sem nome', null, false);
        listIdToPersonId[list.id] = newPersonId;
        await new Promise(r => setTimeout(r, 30)); // pequena pausa pra não afogar o servidor
    }

    const cardsToImport = trelloData.cards.filter(c => {
        if (!listIdToPersonId[c.idList]) return false; // lista foi pulada (arquivada e includeArchived=false)
        if (!includeArchived && c.closed) return false;
        return true;
    });

    progressEl.textContent = `Importando ${cardsToImport.length} tarefa(s)...`;
    let done = 0;

    for (const trelloCard of cardsToImport) {
        const personId = listIdToPersonId[trelloCard.idList];

        // Junta itens de checklist do Trello (se tiver) como linhas do post-it
        let lines = [];
        if (Array.isArray(trelloData.checklists)) {
            const cardChecklists = trelloData.checklists.filter(cl => cl.idCard === trelloCard.id);
            cardChecklists.forEach(cl => {
                (cl.checkItems || []).forEach(item => lines.push(item.name));
            });
        }
        if (lines.length === 0 && trelloCard.desc) {
            lines = trelloCard.desc.split('\n').map(l => l.trim()).filter(Boolean);
        }

        const dueDate = trelloCard.due ? new Date(trelloCard.due).toISOString().slice(0, 10) : '';

        const newCardId = addCard({
            personId,
            title: trelloCard.name || 'Sem título',
            lines,
            color: 'yellow',
            priority: 'media',
            dueDate,
            author: `Importado do Trello por ${deriveNameFromEmail(currentUserName)}`,
            attachments: [],
            customValues: {},
            labelIds: [],
            stickerId: null,
            coverImage: null
        });

        // Restaura o estado (marcado/desmarcado) real dos itens do checklist do Trello
        if (Array.isArray(trelloData.checklists) && lines.length > 0) {
            const card = state.cards.find(c => c.id === newCardId);
            if (card) {
                const cardChecklists = trelloData.checklists.filter(cl => cl.idCard === trelloCard.id);
                let idx = 0;
                cardChecklists.forEach(cl => {
                    (cl.checkItems || []).forEach(item => {
                        if (card.checklist[idx]) {
                            card.checklist[idx].checked = item.state === 'complete';
                        }
                        idx++;
                    });
                });
                if (trelloCard.closed) card.archived = true;
                persistCard(card);
            }
        }

        done++;
        if (done % 5 === 0 || done === cardsToImport.length) {
            progressEl.textContent = `Importando tarefas... (${done}/${cardsToImport.length})`;
        }
        await new Promise(r => setTimeout(r, 20));
    }

    renderBoard();
    logAudit(`Importou ${lists.length} colunas e ${cardsToImport.length} tarefas do Trello`);
    progressEl.innerHTML = `<i class="fa-solid fa-circle-check"></i> Pronto! ${lists.length} coluna(s) e ${cardsToImport.length} tarefa(s) importadas.`;
    showToast('Importação do Trello concluída!', 'success');
}

function exportBoardData() {
    const payload = {
        exportedAt: new Date().toISOString(),
        people: state.people,
        cards: state.cards
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mse-board-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    showToast('Backup exportado em JSON com sucesso!', 'success');
}

// ==========================================
// PROCESSAMENTO DE ARQUIVOS ANEXADOS
// ==========================================

async function uploadFileToServer(filename, dataUrl) {
    try {
        const res = await apiCall('upload_file.php', { filename, dataUrl });
        if (res && res.success) return res.url;
        return null; // falha — quem chamar decide usar o base64 como reserva
    } catch (err) {
        console.error('Falha ao enviar arquivo pro servidor:', err);
        return null;
    }
}

function processFiles(files) {
    return Promise.all(Array.from(files).map(async (file) => {
        const isImage = file.type.startsWith('image/');
        const dataUrl = await processSingleFile(file);

        const serverUrl = await uploadFileToServer(file.name, dataUrl);
        if (serverUrl) {
            return { name: file.name, url: serverUrl, isImage: isImage };
        }

        // Servidor indisponível — guarda como base64 mesmo (menos ideal, mas não perde o anexo)
        logError(
            'Falha ao enviar anexo pro servidor',
            'O arquivo foi salvo direto no banco como reserva. Verifique se o Apache/MySQL estão ligados e se a pasta uploads/ tem permissão de escrita.'
        );
        return { name: file.name, url: dataUrl, isImage: isImage };
    }));
}

function processSingleFile(file) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.readAsDataURL(file);
    });
}

// ==========================================
// CRUD: PESSOAS
// ==========================================

function addPerson(name, avatarUrl, isDone) {
    const id = generateUniqueId('p');
    const person = { id, name, avatarUrl: avatarUrl || null, isDone: !!isDone };
    state.people.push(person);
    persistPerson(person);
    logAudit(`Criou a coluna "${name}"`);
    return id;
}

function updatePerson(personId, { name, avatarUrl }) {
    const person = state.people.find(p => p.id === personId);
    if (!person) return;
    const oldName = person.name;
    person.name = name;
    if (avatarUrl) person.avatarUrl = avatarUrl;
    persistPerson(person);
    if (oldName !== name) logAudit(`Renomeou a coluna "${oldName}" para "${name}"`);
}

function removePersonAvatar(personId) {
    const person = state.people.find(p => p.id === personId);
    if (!person) return;
    person.avatarUrl = null;
    persistPerson(person);
}

function deletePerson(personId) {
    const person = state.people.find(p => p.id === personId);
    const cardsToTrash = state.cards.filter(c => c.personId === personId);
    cardsToTrash.forEach(c => moveCardToTrash(c, `Coluna "${person ? person.name : ''}" excluída`));
    cardsToTrash.forEach(c => {
        pendingCardDeletes.add(c.id);
        persistCardDelete(c.id, 1, `Coluna "${person ? person.name : ''}" excluída`);
    });
    state.people = state.people.filter(p => p.id !== personId);
    state.cards = state.cards.filter(c => c.personId !== personId);
    pendingPersonDeletes.add(personId);
    persistPersonDelete(personId);
    saveState();
    if (person) logAudit(`Excluiu a coluna "${person.name}"`);
}

// ==========================================
// CRUD: POST-ITS (CARDS)
// ==========================================

function addCard({ personId, title, lines, color, priority, dueDate, author, attachments, customValues, labelIds, stickerId, coverImage, startDate, resumo, departamentos, assignees }) {
    const id = generateUniqueId('c');

    const card = {
        id, personId, title, color,
        priority: priority || 'media',
        dueDate: dueDate || '',
        startDate: startDate || null,
        // Texto livre que explica do que se trata a tarefa. Aparece ao abrir o
        // post-it. Não é a mesma coisa que "observacao", que é a anotação do
        // Dashboard de Entregas.
        resumo: resumo || '',
        departamentos: departamentos || [],
        author,
        status: 'afazer',
        checklist: lines.map(text => ({ text, checked: false })),
        attachments: attachments || [],
        comments: [],
        assignees: assignees || [],
        archived: false,
        starred: false,
        labelIds: labelIds || [],
        stickerId: stickerId || null,
        coverImage: coverImage || null,
        customValues: customValues || {},
        createdAt: Date.now(),
        completedAt: null
    };

    state.cards.push(card);
    persistCard(card);
    logAudit(`Criou a tarefa "${title}"`);
    fireWebhook('card_created', { title });
    return id;
}

async function updateCard(cardId, { personId, title, lines, color, priority, dueDate, newAttachments, customValues, labelIds, stickerId, coverImage, startDate, resumo, departamentos, assignees }) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    const newChecklist = lines.map((text, i) => {
        const prevItem = card.checklist[i];
        const checked = (prevItem && prevItem.text === text) ? prevItem.checked : false;
        return { text, checked };
    });

    const pessoaAntes = card.personId;
    card.personId = personId;
    marcarEntradaNaRaia(card, pessoaAntes, card.status);
    card.title = title;
    card.color = color;
    card.priority = priority;
    card.dueDate = dueDate;
    card.startDate = startDate || null;
    card.resumo = resumo || '';
    card.checklist = newChecklist;
    card.attachments = [...card.attachments, ...newAttachments];
    if (customValues) card.customValues = customValues;
    if (labelIds) card.labelIds = labelIds;
    if (Array.isArray(departamentos)) card.departamentos = departamentos;
    if (Array.isArray(assignees)) card.assignees = assignees;
    card.stickerId = stickerId || null;
    card.coverImage = coverImage || null;

    // Espera o salvamento terminar de verdade no servidor antes de seguir — evita que a
    // atualização automática (a cada 6s) busque um dado antigo e sobrescreva essa edição.
    await persistCard(card);
    logAudit(`Editou a tarefa "${title}"`);
}

function moveCardToTrash(card, reason) {
    if (!state.trash) state.trash = [];
    state.trash.push({ ...card, deletedAt: Date.now(), deleteReason: reason || '' });
    saveState();
}

// Post-its que foram excluídos na tela mas ainda não confirmaram a exclusão no
// servidor. Enquanto o id estiver aqui, a sincronização automática NUNCA deixa
// esse post-it reaparecer, mesmo que o servidor ainda o devolva (exclusão com
// falha de rede não vira um post-it "ressuscitando" sozinho).
const pendingCardDeletes = new Set();

async function persistCardDelete(cardId, attempt = 1, reason) {
    const ok = await deleteCardFromServer(cardId, reason);
    if (ok) {
        pendingCardDeletes.delete(cardId);
        clearErrorOnce(`card_delete_${cardId}`);
        return true;
    }
    if (attempt < 4) {
        await new Promise(resolve => setTimeout(resolve, 1500 * attempt));
        return persistCardDelete(cardId, attempt + 1, reason);
    }
    logErrorOnce(
        `card_delete_${cardId}`,
        'Não foi possível confirmar a exclusão de uma tarefa no servidor.',
        'Verifique sua internet/conexão. O sistema vai tentar excluir de novo sozinho.'
    );
    return false;
}

async function retryPendingCardDeletes() {
    if (pendingCardDeletes.size === 0) return;
    for (const id of Array.from(pendingCardDeletes)) {
        persistCardDelete(id);
    }
}

function deleteCardById(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (card) moveCardToTrash(card, 'Excluído do quadro');
    state.cards = state.cards.filter(c => c.id !== cardId);
    pendingCardDeletes.add(cardId);
    persistCardDelete(cardId);
    if (card) logAudit(`Excluiu a tarefa "${card.title}" (foi para a lixeira)`);
}

function removeAttachment(cardId, attachmentIndex) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.attachments.splice(attachmentIndex, 1);
    persistCard(card);
}

function toggleChecklistItem(cardId, itemIndex) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.checklist[itemIndex].checked = !card.checklist[itemIndex].checked;
    persistChecklistToggle(cardId, itemIndex, null);
    checkAutomationAutoMove(card);
}

function checkAutomationAutoMove(card) {
    if (!state.settings.autoMoveOnComplete) return;
    const progress = getProgress(card);
    if (progress.total === 0 || progress.percent !== 100) return;

    const currentPerson = state.people.find(p => p.id === card.personId);
    if (currentPerson && currentPerson.isDone) return;
    if (card.status === 'done') return;

    const statusAntes = card.status;
    card.status = 'done';
    marcarEntradaNaRaia(card, card.personId, statusAntes);
    persistCard(card);
    logAudit(`Automação moveu "${card.title}" para a raia Concluído (checklist 100%)`);
    showToast(`"${card.title}" foi movido automaticamente para Concluído`, 'success');
}

function moveCard(cardId, newPersonId, newStatus) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    const pessoaAntes = card.personId;
    const statusAntes = card.status;
    card.personId = newPersonId;
    if (newStatus) card.status = newStatus;
    marcarEntradaNaRaia(card, pessoaAntes, statusAntes);

    const targetPerson = state.people.find(p => p.id === newPersonId);
    const isNowDone = (targetPerson && targetPerson.isDone) || newStatus === 'done';

    if (isNowDone) {
        if (!card.completedAt) card.completedAt = Date.now();
    } else {
        card.completedAt = null;
    }

    persistCardMove(cardId, newPersonId, newStatus, card.completedAt);

    // Programação: item de reunião acompanha a raia nova na aba Reuniões
    if (SINCRONIZA_REUNIAO_COM_QUADRO && card.reuniao && statusDaReuniao(card) !== reuniaoPelaRaia(card)) {
        card.reuniaoStatus = reuniaoPelaRaia(card);
        persistCard(card);
        const label = REUNIAO_COLUNAS.find(c => c.key === card.reuniaoStatus).label;
        setTimeout(() => logAudit(`Reuniões: "${card.title}" foi para ${label} (acompanhou o quadro)`), 0);
    }

    if (isNowDone) {
        fireWebhook('card_completed', { title: card.title });
    }
}

// ==========================================
// COMENTÁRIOS PARTICULARES (Dashboard, só no quadro de Planejamento)
// ==========================================
// Conversa reservada sobre UMA tarefa, entre os Admins e UMA pessoa. O Admin
// começa o assunto; a pessoa responde ali mesmo. Os dois lados podem anexar
// fotos e arquivos. Nada disso aparece nos comentários normais do post-it nem
// pro resto da equipe.
//
// Como as conversas são separadas: cada mensagem carrega "threadUser", que é
// a PESSOA do assunto (nunca o Admin). Assim "a conversa sobre esta tarefa
// com o João" é sempre o mesmo fio, tanto faz qual Admin escreveu.
//
// Quem enxerga um fio: a própria pessoa (threadUser) e quem tem cargo Admin.
// Admin é um CARGO, não uma pessoa — então outro Admin também vê o fio, do
// mesmo jeito que já via na primeira versão. O que ninguém de fora vê é o
// conteúdo: quem não é Admin só enxerga o próprio fio.
//
// Mora no board_state (state.privateComments), não numa coluna nova da tabela
// `cards`: não precisa de migração de banco, e a notificação depende de todo
// mundo reler a mesma lista — que é o que a sincronização automática já faz
// com o blob a cada 6 segundos (mesmo caminho de state.mentions).

function ensurePrivateComments() {
    if (!Array.isArray(state.privateComments)) state.privateComments = [];

    // Migração do formato antigo (mensagem de mão única: toUser/byUser/readAt)
    // pro formato de conversa (threadUser/readBy/attachments).
    state.privateComments.forEach(pc => {
        if (!pc.threadUser) pc.threadUser = pc.toUser || pc.byUser;
        if (!Array.isArray(pc.attachments)) pc.attachments = [];
        if (!pc.readBy || typeof pc.readBy !== 'object') {
            pc.readBy = {};
            // No formato antigo só o destinatário tinha marca de leitura
            if (pc.readAt && pc.toUser) pc.readBy[pc.toUser] = pc.readAt;
        }
    });

    return state.privateComments;
}

function ehAdminDoQuadro(user) {
    return !!user && (state.members || {})[user] === 'Admin';
}

// Quem pode ABRIR um assunto novo: só cargo Admin, e só no Planejamento.
// (Responder num assunto existente é liberado pra pessoa dele — ver
// podeResponderNoAssunto.)
function podeEscreverComentarioParticular() {
    return QUADRO_COMO_PLANEJAMENTO && ehAdminDoQuadro(currentUserName);
}

// Eu participo deste fio?
function participoDoAssunto(threadUser) {
    if (!QUADRO_COMO_PLANEJAMENTO) return false;
    return threadUser === currentUserName || ehAdminDoQuadro(currentUserName);
}

function podeResponderNoAssunto(threadUser) {
    return participoDoAssunto(threadUser);
}

// Mensagens de um fio (tarefa + pessoa), em ordem cronológica
function getMensagensDoAssunto(cardId, threadUser) {
    return ensurePrivateComments()
        .filter(pc => pc.cardId === cardId && pc.threadUser === threadUser)
        .sort((a, b) => a.ts - b.ts);
}

// Comentários de uma tarefa que ESTA pessoa pode ver: Admin vê todos os fios;
// qualquer outra pessoa só vê o fio dela.
function getComentariosParticularesVisiveis(cardId) {
    const todos = ensurePrivateComments().filter(pc => pc.cardId === cardId);
    if (ehAdminDoQuadro(currentUserName)) return todos;
    return todos.filter(pc => pc.threadUser === currentUserName);
}

// Os fios abertos numa tarefa que eu posso ver (lista de e-mails de pessoas)
function getAssuntosDaTarefa(cardId) {
    const vistos = [];
    getComentariosParticularesVisiveis(cardId).forEach(pc => {
        if (!vistos.includes(pc.threadUser)) vistos.push(pc.threadUser);
    });
    return vistos.sort((a, b) => deriveNameFromEmail(a).localeCompare(deriveNameFromEmail(b), 'pt-BR'));
}

// Mensagem não lida por mim = eu participo, não fui eu que escrevi, e ainda
// não abri. É isso que alimenta o contador do sino e o destaque na tabela.
function naoLidaPorMim(pc) {
    if (!participoDoAssunto(pc.threadUser)) return false;
    if (pc.byUser === currentUserName) return false;
    return !(pc.readBy && pc.readBy[currentUserName]);
}

function getComentariosParticularesNaoLidos() {
    return ensurePrivateComments().filter(naoLidaPorMim);
}

function updatePrivateNotesBadge() {
    const badge = document.getElementById('privateNotesBadge');
    if (!badge) return;
    const n = getComentariosParticularesNaoLidos().length;
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.style.display = n > 0 ? 'inline-flex' : 'none';
}

// ---------- Modal da conversa de UMA tarefa ----------

let privateCommentCardId = null;
let privateCommentThreadUser = null;
// Arquivos escolhidos mas ainda não enviados (some ao fechar o modal)
let privateCommentPendingFiles = [];

function openPrivateCommentModal(cardId, threadUser) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card) return;

    privateCommentCardId = cardId;
    privateCommentPendingFiles = [];

    const ehAdmin = ehAdminDoQuadro(currentUserName);
    const assuntos = getAssuntosDaTarefa(cardId);

    // Qual conversa abrir: a pedida, senão a primeira que existir, senão
    // (Admin) um assunto novo com o palpite de destinatário.
    if (threadUser && participoDoAssunto(threadUser)) {
        privateCommentThreadUser = threadUser;
    } else if (!ehAdmin) {
        privateCommentThreadUser = currentUserName;
    } else if (assuntos.length > 0) {
        privateCommentThreadUser = assuntos[0];
    } else {
        const coluna = (state.people || []).find(p => p.id === card.personId);
        privateCommentThreadUser = coluna ? adivinhaUsuarioDaColuna(coluna, listaDeDestinatarios()) : null;
    }

    document.getElementById('privateCommentCardTitle').textContent = card.title || '(sem título)';
    renderPrivateCommentThreadPicker();
    renderPrivateCommentThread();
    renderPrivateCommentAttachDraft();
    marcarComentariosParticularesComoLidos(cardId, privateCommentThreadUser);

    const texto = document.getElementById('privateCommentText');
    if (texto) texto.value = '';
    const fileInput = document.getElementById('privateCommentFiles');
    if (fileInput) fileInput.value = '';

    document.getElementById('privateCommentModal').style.display = 'flex';
}

// Todo mundo cadastrado em Membros, menos a conta de serviço e eu mesmo
function listaDeDestinatarios() {
    return Object.keys(state.members || {})
        .filter(u => u !== BOOTSTRAP_ADMIN_EMAIL && u !== currentUserName)
        .sort((a, b) => deriveNameFromEmail(a).localeCompare(deriveNameFromEmail(b), 'pt-BR'));
}

// Seletor "Assunto com": pro Admin é a lista inteira de pessoas (dá pra abrir
// assunto novo com qualquer uma); pra quem não é Admin nem aparece, porque só
// existe um fio possível — o dela.
function renderPrivateCommentThreadPicker() {
    const wrap = document.getElementById('privateCommentThreadPicker');
    const select = document.getElementById('privateCommentTo');
    if (!wrap || !select) return;

    if (!ehAdminDoQuadro(currentUserName)) {
        wrap.style.display = 'none';
        return;
    }

    wrap.style.display = 'block';

    const comAssunto = getAssuntosDaTarefa(privateCommentCardId);
    const candidatos = listaDeDestinatarios();
    // Junta quem já tem conversa com quem ainda não tem, sem repetir
    const todos = [...comAssunto, ...candidatos.filter(u => !comAssunto.includes(u))];

    if (todos.length === 0) {
        select.innerHTML = '<option value="">(nenhuma pessoa cadastrada em Membros)</option>';
        return;
    }

    select.innerHTML = todos.map(u => {
        const qtd = getMensagensDoAssunto(privateCommentCardId, u).length;
        const marca = qtd > 0 ? ` (${qtd})` : ' — novo assunto';
        return `<option value="${escapeHtml(u)}" ${u === privateCommentThreadUser ? 'selected' : ''}>${escapeHtml(deriveNameFromEmail(u))}${marca}</option>`;
    }).join('');
}

// Tenta casar o nome da coluna ("Ana (Engenharia)") com um e-mail cadastrado
// ("ana.silva@mse.com.br"). Só um palpite pro seletor já vir preenchido — o
// Admin confirma ou troca antes de enviar.
function adivinhaUsuarioDaColuna(coluna, candidatos) {
    if (coluna.memberEmail && candidatos.includes(coluna.memberEmail)) return coluna.memberEmail;

    const nomeColuna = (coluna.name || '').toLowerCase();
    if (!nomeColuna) return candidatos[0] || null;

    return candidatos.find(u => {
        const primeiroNome = deriveNameFromEmail(u).split(' ')[0].toLowerCase();
        return primeiroNome.length >= 3 && nomeColuna.includes(primeiroNome);
    }) || candidatos[0] || null;
}

function renderPrivateCommentThread() {
    const box = document.getElementById('privateCommentThread');
    if (!box || !privateCommentCardId) return;

    const composer = document.getElementById('privateCommentComposer');
    const podeResponder = privateCommentThreadUser && podeResponderNoAssunto(privateCommentThreadUser);
    if (composer) composer.style.display = podeResponder ? 'block' : 'none';

    if (!privateCommentThreadUser) {
        box.innerHTML = '<p class="private-comment-empty">Escolha para quem é o comentário.</p>';
        return;
    }

    const lista = getMensagensDoAssunto(privateCommentCardId, privateCommentThreadUser);

    if (lista.length === 0) {
        box.innerHTML = '<p class="private-comment-empty">Nenhum comentário ainda. Escreva o primeiro abaixo.</p>';
        return;
    }

    box.innerHTML = lista.map(pc => montaLinhaComentarioParticular(pc, true)).join('');
    ligarBotoesDeExcluir(box);
    box.scrollTop = box.scrollHeight; // abre já mostrando a mensagem mais nova
}

function ligarBotoesDeExcluir(box) {
    box.querySelectorAll('button[data-del-private]').forEach(btn => {
        btn.addEventListener('click', () => excluirComentarioParticular(btn.dataset.delPrivate));
    });
}

function montaAnexosDoComentario(pc) {
    if (!pc.attachments || pc.attachments.length === 0) return '';
    const itens = pc.attachments.map(att => {
        if (att.isImage) {
            return `<a href="${att.url}" target="_blank" rel="noopener" title="Clique para ampliar: ${escapeHtml(att.name)}"><img src="${att.url}" class="private-comment-img" alt="${escapeHtml(att.name)}"></a>`;
        }
        return `<a href="${att.url}" target="_blank" rel="noopener" download="${escapeHtml(att.name)}" class="attachment-doc" title="${escapeHtml(att.name)}"><i class="fa-solid fa-file"></i> ${escapeHtml(att.name)}</a>`;
    }).join('');
    return `<div class="private-comment-attachments">${itens}</div>`;
}

function montaLinhaComentarioParticular(pc, dentroDaTarefa) {
    const d = new Date(pc.ts);
    const quando = d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    // Só quem escreveu pode apagar a própria mensagem
    const botaoExcluir = (pc.byUser === currentUserName)
        ? `<button type="button" class="private-comment-del" data-del-private="${escapeHtml(pc.id)}" title="Excluir"><i class="fa-solid fa-trash-can"></i></button>`
        : '';

    const contexto = dentroDaTarefa
        ? ''
        : `<span class="private-comment-card">em "${escapeHtml(pc.cardTitle || '')}" · assunto com ${escapeHtml(deriveNameFromEmail(pc.threadUser))}</span>`;

    const souEu = pc.byUser === currentUserName;
    const naoLida = naoLidaPorMim(pc);
    const texto = (pc.text || '').trim();

    return `
        <div class="private-comment-item${souEu ? ' is-mine' : ''}${naoLida ? ' is-unread' : ''}">
            <div class="private-comment-meta">
                <span><strong>${escapeHtml(deriveNameFromEmail(pc.byUser))}</strong>${souEu ? ' (você)' : ''}</span>
                <span>${quando}</span>
            </div>
            ${contexto}
            ${texto ? `<div class="private-comment-text">${linkifyText(texto)}</div>` : ''}
            ${montaAnexosDoComentario(pc)}
            ${botaoExcluir}
        </div>
    `;
}

// ---------- Anexos ainda não enviados ----------

function adicionarArquivosAoComentario(fileList) {
    privateCommentPendingFiles = privateCommentPendingFiles.concat(Array.from(fileList || []));
    renderPrivateCommentAttachDraft();
}

function renderPrivateCommentAttachDraft() {
    const box = document.getElementById('privateCommentAttachDraft');
    if (!box) return;

    if (privateCommentPendingFiles.length === 0) {
        box.innerHTML = '';
        return;
    }

    box.innerHTML = privateCommentPendingFiles.map((f, i) =>
        `<span class="existing-attachment-chip"><i class="fa-solid fa-paperclip"></i> ${escapeHtml(f.name)} <button type="button" data-drop-file="${i}" title="Tirar este arquivo">&times;</button></span>`
    ).join('');

    box.querySelectorAll('button[data-drop-file]').forEach(btn => {
        btn.addEventListener('click', () => {
            privateCommentPendingFiles.splice(parseInt(btn.dataset.dropFile, 10), 1);
            renderPrivateCommentAttachDraft();
        });
    });
}

// ---------- Enviar ----------

async function enviarComentarioParticular() {
    const card = (state.cards || []).find(c => c.id === privateCommentCardId);
    if (!card) return;

    // Admin pode trocar o destinatário na hora de enviar (abre assunto novo)
    const select = document.getElementById('privateCommentTo');
    if (ehAdminDoQuadro(currentUserName) && select && select.value) {
        privateCommentThreadUser = select.value;
    }

    if (!privateCommentThreadUser) { showToast('Escolha para quem é o comentário.'); return; }
    if (!podeResponderNoAssunto(privateCommentThreadUser)) return;

    const texto = document.getElementById('privateCommentText').value.trim();
    const temArquivos = privateCommentPendingFiles.length > 0;

    if (!texto && !temArquivos) {
        showToast('Escreva algo ou anexe um arquivo antes de enviar.');
        return;
    }

    const btn = document.getElementById('sendPrivateCommentBtn');
    const rotuloOriginal = btn ? btn.innerHTML : '';
    if (btn) {
        // O upload pode demorar; trava o botão pra não enviar duas vezes
        btn.disabled = true;
        btn.innerHTML = temArquivos
            ? '<i class="fa-solid fa-spinner fa-spin"></i> Enviando arquivos...'
            : '<i class="fa-solid fa-spinner fa-spin"></i> Enviando...';
    }

    let anexos = [];
    try {
        if (temArquivos) anexos = await processFiles(privateCommentPendingFiles);
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = rotuloOriginal; }
    }

    ensurePrivateComments().push({
        id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        cardId: card.id,
        cardTitle: card.title,
        threadUser: privateCommentThreadUser,
        byUser: currentUserName,
        text: texto,
        attachments: anexos,
        ts: Date.now(),
        // Quem escreve já leu a própria mensagem
        readBy: { [currentUserName]: Date.now() }
    });

    saveState();
    // O texto do comentário NÃO entra no log de auditoria de propósito — o log
    // é visível a outros Admins e o recado é particular.
    logAudit(`Escreveu um comentário particular no assunto com ${privateCommentThreadUser} na tarefa "${card.title}"`);

    document.getElementById('privateCommentText').value = '';
    privateCommentPendingFiles = [];
    const fileInput = document.getElementById('privateCommentFiles');
    if (fileInput) fileInput.value = '';

    renderPrivateCommentAttachDraft();
    renderPrivateCommentThreadPicker();
    renderPrivateCommentThread();
    if (typeof renderDeliveryReport === 'function') renderDeliveryReport();
    showToast('Comentário particular enviado.', 'success');
}

function excluirComentarioParticular(id) {
    const pc = ensurePrivateComments().find(x => x.id === id);
    if (!pc || pc.byUser !== currentUserName) return;

    showConfirm('Excluir este comentário particular?', () => {
        state.privateComments = state.privateComments.filter(x => x.id !== id);
        saveState();
        renderPrivateCommentThreadPicker();
        renderPrivateCommentThread();
        renderPrivateNotesList();
        updatePrivateNotesBadge();
        if (typeof renderDeliveryReport === 'function') renderDeliveryReport();
    });
}

// Abrir a conversa marca como lidas as mensagens que não são minhas.
function marcarComentariosParticularesComoLidos(cardId, threadUser) {
    if (!threadUser) return;

    const pendentes = ensurePrivateComments().filter(
        pc => pc.cardId === cardId && pc.threadUser === threadUser && naoLidaPorMim(pc)
    );
    if (pendentes.length === 0) return;

    pendentes.forEach(pc => {
        if (!pc.readBy) pc.readBy = {};
        pc.readBy[currentUserName] = Date.now();
    });
    saveState();
    updatePrivateNotesBadge();
}

// ---------- Caixa de entrada (sino do cabeçalho) ----------

function renderPrivateNotesList() {
    const box = document.getElementById('privateNotesList');
    if (!box) return;

    // Tudo que eu participo e não fui eu que escrevi, mais recente primeiro
    const meus = ensurePrivateComments()
        .filter(pc => participoDoAssunto(pc.threadUser) && pc.byUser !== currentUserName)
        .sort((a, b) => b.ts - a.ts);

    if (meus.length === 0) {
        box.innerHTML = '<p class="private-comment-empty">Nenhum comentário particular para você.</p>';
        return;
    }

    box.innerHTML = meus.map(pc => `
        <div class="private-note-entry" data-open-card="${escapeHtml(pc.cardId)}" data-open-thread="${escapeHtml(pc.threadUser)}">
            ${montaLinhaComentarioParticular(pc, false)}
        </div>
    `).join('');

    ligarBotoesDeExcluir(box);

    // Clicar na notificação abre a conversa daquela tarefa
    box.querySelectorAll('.private-note-entry').forEach(entry => {
        entry.addEventListener('click', (e) => {
            if (e.target.closest('button') || e.target.closest('a')) return;
            document.getElementById('privateNotesModal').style.display = 'none';
            openPrivateCommentModal(entry.dataset.openCard, entry.dataset.openThread);
        });
    });
}

function abrirCaixaDeComentariosParticulares() {
    renderPrivateNotesList();
    document.getElementById('privateNotesModal').style.display = 'flex';

    // Abrir a caixa marca tudo como lido
    const naoLidos = getComentariosParticularesNaoLidos();
    if (naoLidos.length > 0) {
        naoLidos.forEach(pc => {
            if (!pc.readBy) pc.readBy = {};
            pc.readBy[currentUserName] = Date.now();
        });
        saveState();
        updatePrivateNotesBadge();
    }
}

// ---------- Notificação de chegada ----------

let knownPrivateCommentIds = null;

// Chamada pela sincronização automática, no mesmo lugar onde as menções e as
// mensagens de chat são conferidas.
function checkForNewPrivateComments(frescos) {
    if (knownPrivateCommentIds === null) {
        // Primeira passada da sessão: só memoriza, não avisa retroativamente
        knownPrivateCommentIds = new Set(frescos.map(pc => pc.id));
        return;
    }

    const novos = frescos.filter(pc => !knownPrivateCommentIds.has(pc.id));
    knownPrivateCommentIds = new Set(frescos.map(pc => pc.id));

    // Avisa tanto a pessoa (recado do Admin) quanto os Admins (resposta dela)
    const praMim = novos.filter(pc => pc.byUser !== currentUserName && participoDoAssunto(pc.threadUser));
    if (praMim.length === 0) return;

    // Um pop-up por mensagem nova, com botão pra ir direto na conversa.
    // Limitado a 3 de uma vez pra não empilhar a tela; o resto fica no sino.
    praMim.slice(0, 3).forEach(pc => showPrivateCommentPopup(pc));

    if (praMim.length > 3) {
        showToast(`<i class="fa-solid fa-user-lock"></i> e mais ${praMim.length - 3} comentário(s) particular(es) — veja no cadeado do topo`, 'success');
    }
}

// Pop-up próprio (não é a notificação do navegador): cartãozinho no canto
// avisando que chegou mensagem, com um botão que abre a conversa na hora.
function showPrivateCommentPopup(pc) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    // Se já existe um pop-up dessa mesma mensagem na tela, não duplica
    if (container.querySelector(`[data-popup-pc="${pc.id}"]`)) return;

    const previa = (pc.text || '').trim()
        ? `${pc.text.slice(0, 80)}${pc.text.length > 80 ? '…' : ''}`
        : 'Enviou um arquivo.';

    const popup = document.createElement('div');
    popup.className = 'private-popup';
    popup.dataset.popupPc = pc.id;
    popup.innerHTML = `
        <button type="button" class="private-popup-close" title="Fechar">&times;</button>
        <div class="private-popup-head">
            <span class="private-popup-icon"><i class="fa-solid fa-user-lock"></i></span>
            <span class="private-popup-title">Você tem uma mensagem</span>
        </div>
        <div class="private-popup-from">${escapeHtml(deriveNameFromEmail(pc.byUser))} · ${escapeHtml(pc.cardTitle || '')}</div>
        <div class="private-popup-preview">${escapeHtml(previa)}</div>
        <button type="button" class="private-popup-action">
            <i class="fa-solid fa-arrow-right"></i> Ver mensagem
        </button>
    `;

    popup.querySelector('.private-popup-close').addEventListener('click', () => popup.remove());

    popup.querySelector('.private-popup-action').addEventListener('click', () => {
        popup.remove();
        irParaComentarioParticular(pc);
    });

    container.appendChild(popup);

    // Some sozinho depois de meio minuto — tempo de sobra pra ler e clicar,
    // e a mensagem continua no cadeado do topo de qualquer jeito.
    setTimeout(() => popup.remove(), 30000);
}

// Abre a conversa da mensagem avisada. No quadro o Dashboard pode estar
// fechado, então fecha o que estiver aberto por cima antes.
function irParaComentarioParticular(pc) {
    const notes = document.getElementById('privateNotesModal');
    if (notes) notes.style.display = 'none';
    openPrivateCommentModal(pc.cardId, pc.threadUser);
}

// ---------- Verificação própria (independente do refresh do quadro) ----------
//
// A sincronização automática do quadro para enquanto QUALQUER modal está
// aberto (pra não atrapalhar quem digita). Só que o Dashboard é um modal —
// então, sem isto aqui, quem estivesse com o Dashboard ou a própria conversa
// aberta nunca receberia o aviso de mensagem nova. Este verificador roda
// sozinho, só lê o blob e só mexe em state.privateComments.

let privateCommentsPollTimer = null;

async function pollPrivateComments() {
    if (!QUADRO_COMO_PLANEJAMENTO) return;
    if (!currentUserName) return;

    const blob = await fetchBoardStateFromServer();
    if (!blob || !Array.isArray(blob.privateComments)) return;

    // Junta o que veio do servidor com o que tem aqui, casando por id. Não é
    // uma substituição direta de propósito: uma mensagem recém-enviada (ou
    // uma marca de "li isto") pode ainda não ter chegado ao servidor, e
    // trocar a lista inteira a faria sumir da tela por alguns segundos.
    const porId = new Map(blob.privateComments.map(pc => [pc.id, pc]));
    (state.privateComments || []).forEach(local => {
        const doServidor = porId.get(local.id);
        if (!doServidor) {
            porId.set(local.id, local); // ainda não subiu
        } else {
            // Mantém as marcas de leitura dos dois lados
            doServidor.readBy = Object.assign({}, doServidor.readBy || {}, local.readBy || {});
        }
    });

    const juntos = Array.from(porId.values());
    checkForNewPrivateComments(juntos);
    state.privateComments = juntos;
    ensurePrivateComments();
    updatePrivateNotesBadge();

    // Se a conversa estiver aberta na tela, redesenha pra mostrar o que chegou
    const modal = document.getElementById('privateCommentModal');
    if (modal && modal.style.display === 'flex') {
        renderPrivateCommentThread();
        marcarComentariosParticularesComoLidos(privateCommentCardId, privateCommentThreadUser);
    }
}

// ---------- Ligação dos botões ----------

// Roda tanto no quadro (board.html) quanto na página solta do Dashboard
// (dashboard-entregas.html). Cada elemento é ligado só se existir naquela
// página — a página do Dashboard, por exemplo, não tem o sino do cabeçalho.
function setupComentariosParticulares() {
    if (!QUADRO_COMO_PLANEJAMENTO) return;

    const sino = document.getElementById('privateNotesBtn');
    if (sino) {
        // O sino aparece pra todo mundo no Planejamento: quem recebe precisa
        // ver o aviso, e Admin também precisa ver as respostas que chegam.
        sino.style.display = 'inline-flex';
        sino.addEventListener('click', abrirCaixaDeComentariosParticulares);
    }

    const fecharCaixa = document.getElementById('closePrivateNotesModalBtn');
    if (fecharCaixa) {
        fecharCaixa.addEventListener('click', () => {
            document.getElementById('privateNotesModal').style.display = 'none';
        });
    }

    const fecharThread = document.getElementById('closePrivateCommentModalBtn');
    if (fecharThread) {
        fecharThread.addEventListener('click', () => {
            document.getElementById('privateCommentModal').style.display = 'none';
            privateCommentPendingFiles = [];
        });
    }

    const enviar = document.getElementById('sendPrivateCommentBtn');
    if (enviar) enviar.addEventListener('click', enviarComentarioParticular);

    // Trocar de pessoa no seletor troca a conversa mostrada
    const select = document.getElementById('privateCommentTo');
    if (select) {
        select.addEventListener('change', () => {
            privateCommentThreadUser = select.value || null;
            renderPrivateCommentThread();
            marcarComentariosParticularesComoLidos(privateCommentCardId, privateCommentThreadUser);
        });
    }

    const fileInput = document.getElementById('privateCommentFiles');
    if (fileInput) {
        fileInput.addEventListener('change', () => {
            adicionarArquivosAoComentario(fileInput.files);
            fileInput.value = ''; // permite escolher o mesmo arquivo de novo
        });
    }

    // Colar print direto na conversa, igual ao formulário de tarefa. Mandar
    // um print é metade do uso de um comentário particular — obrigar a salvar
    // em disco antes tornava isso mais trabalhoso do que precisava.
    const modalConversa = document.getElementById('privateCommentModal');
    if (modalConversa) {
        modalConversa.addEventListener('paste', (e) => {
            if (modalConversa.style.display !== 'flex') return;
            const arquivos = extrairImagensDoEvento(e);
            if (arquivos.length === 0) return; // colou texto: deixa o campo tratar
            e.preventDefault();
            adicionarArquivosAoComentario(arquivos);
            showToast(`${arquivos.length} arquivo(s) colado(s).`, 'success');
        });
    }

    // Ctrl+Enter envia (Enter sozinho quebra linha)
    const texto = document.getElementById('privateCommentText');
    if (texto) {
        texto.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                enviarComentarioParticular();
            }
        });
    }

    updatePrivateNotesBadge();

    // 10 segundos: rápido o bastante pra parecer conversa, e é só uma leitura
    // do blob (o mesmo que a sincronização do quadro já faz a cada 6s).
    if (privateCommentsPollTimer) clearInterval(privateCommentsPollTimer);
    privateCommentsPollTimer = setInterval(pollPrivateComments, 10000);
}

// ==========================================
// TAREFAS RECORRENTES (só no quadro de Planejamento)
// ==========================================
// Uma tarefa marcada como recorrente é uma rotina que se repete: diária,
// semanal (num dia da semana) ou mensal (num dia do mês). Sempre às 07:00 ela
// SAI de "Concluída" e volta pra raia escolhida, na coluna de origem — com a
// data de início e de vencimento atualizadas pro novo ciclo
// (datasDoCicloRecorrente).
//
// Não existe cron/agendador no servidor, então quem dispara o reinício é o
// próprio navegador de quem está com o quadro aberto (ou de quem abrir
// depois). O que impede de rodar duas vezes é a data guardada em
// state.recurringTasks.lastResetDate: só roda quando a data de hoje é
// diferente da última rodada E já passou das 07:00. Como esse campo vive no
// board_state (o mesmo blob que todo mundo relê a cada 6 segundos), quem
// abrir o quadro às 11h ainda pega o reinício do dia se ninguém abriu antes.

// Horário PADRÃO de reinício (07:00). Cada tarefa guarda o próprio horário em
// resetHour/resetMinute — este valor só é usado pra tarefas novas e pras
// antigas, que foram criadas quando o horário era fixo pra todo mundo.
const RECURRING_RESET_HOUR = 7;
const RECURRING_RESET_MINUTE = 0;

// Horário de uma tarefa, sempre como {hora, minuto} válidos
function horarioDaRecorrencia(t) {
    const hora = (t && typeof t.resetHour === 'number') ? t.resetHour : RECURRING_RESET_HOUR;
    const minuto = (t && typeof t.resetMinute === 'number') ? t.resetMinute : RECURRING_RESET_MINUTE;
    return { hora, minuto };
}

// "07:00" — pra mostrar na tela e preencher o <input type="time">
function horarioDaRecorrenciaTexto(t) {
    const { hora, minuto } = horarioDaRecorrencia(t);
    return `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`;
}

// Data local no formato AAAA-MM-DD. É de propósito que NÃO usa toISOString():
// aquele converte pra UTC e, de madrugada, devolveria o dia errado no Brasil.
function recurringDateKey(date) {
    const d = date || new Date();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${mes}-${dia}`;
}

// Com que frequência uma tarefa recorrente se repete.
//   diaria  → todo dia às 07:00
//   semanal → num dia da semana escolhido (weekday: 0=domingo … 6=sábado)
//   mensal  → num dia do mês escolhido (monthday: 1 a 31)
const RECURRING_FREQUENCIES = [
    { key: 'diaria', label: 'Diária' },
    { key: 'semanal', label: 'Semanal' },
    { key: 'mensal', label: 'Mensal' }
];

const RECURRING_WEEKDAYS = [
    { key: 1, label: 'Segunda-feira' },
    { key: 2, label: 'Terça-feira' },
    { key: 3, label: 'Quarta-feira' },
    { key: 4, label: 'Quinta-feira' },
    { key: 5, label: 'Sexta-feira' },
    { key: 6, label: 'Sábado' },
    { key: 0, label: 'Domingo' }
];

// Garante que a estrutura existe no state (quadros antigos não têm).
// lastResetDate começa valendo HOJE de propósito: assim, ao ligar a
// funcionalidade, nada é movido na hora — o primeiro reinício de verdade
// acontece na próxima data agendada.
function ensureRecurringState() {
    if (!state.recurringTasks || typeof state.recurringTasks !== 'object' || Array.isArray(state.recurringTasks)) {
        state.recurringTasks = { tasks: [], lastResetDate: recurringDateKey() };
    }
    const rec = state.recurringTasks;
    if (!Array.isArray(rec.tasks)) rec.tasks = [];
    if (!rec.lastResetDate) rec.lastResetDate = recurringDateKey();

    // Migração: antes só existia "todo dia" e uma única data de controle pro
    // quadro inteiro (rec.lastResetDate). Agora cada tarefa tem a própria
    // frequência e a própria data do último reinício — sem isso, uma tarefa
    // semanal e uma diária brigariam pela mesma data de controle.
    rec.tasks.forEach(t => {
        if (!t.frequency) t.frequency = 'diaria';
        if (t.frequency === 'semanal' && typeof t.weekday !== 'number') t.weekday = 1;
        if (t.frequency === 'mensal' && typeof t.monthday !== 'number') t.monthday = 1;
        if (!t.lastResetDate) t.lastResetDate = rec.lastResetDate;
        // Tarefas criadas quando o horário era fixo pro quadro inteiro
        // continuam nas 07:00, que era o comportamento delas.
        if (typeof t.resetHour !== 'number') t.resetHour = RECURRING_RESET_HOUR;
        if (typeof t.resetMinute !== 'number') t.resetMinute = RECURRING_RESET_MINUTE;
    });

    return rec;
}

function isRecurringCard(cardId) {
    return ensureRecurringState().tasks.some(t => t.cardId === cardId);
}

// Quantos dias tem o mês da data passada (28, 29, 30 ou 31).
function diasNoMes(date) {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
}

// A data bate com a regra de repetição da tarefa?
function dataBateComRecorrencia(t, date) {
    if (t.frequency === 'semanal') {
        return date.getDay() === (typeof t.weekday === 'number' ? t.weekday : 1);
    }
    if (t.frequency === 'mensal') {
        // Dia 31 num mês de 30 dias cai no dia 30; dia 30 em fevereiro cai no
        // 28/29. Sem isso, uma tarefa marcada pro dia 31 simplesmente pularia
        // os meses curtos.
        const alvo = Math.min(typeof t.monthday === 'number' ? t.monthday : 1, diasNoMes(date));
        return date.getDate() === alvo;
    }
    return true; // diária
}

// Última vez que a tarefa DEVERIA ter reiniciado, olhando pra trás a partir
// de hoje. Devolve a data no formato AAAA-MM-DD, ou null se não achou.
//
// Existe pra dar conta do atraso: se ninguém abriu o quadro na segunda de
// manhã, a tarefa semanal ainda reinicia quando alguém abrir na quarta, em
// vez de sumir até a segunda seguinte.
function ultimaOcorrenciaRecorrente(t, agora) {
    const d = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());

    // 400 dias cobre com folga qualquer regra mensal (o maior intervalo
    // possível é ~31 dias) e evita laço infinito se algo vier torto.
    for (let i = 0; i < 400; i++) {
        if (dataBateComRecorrencia(t, d)) {
            // No próprio dia de hoje só conta se o horário da tarefa já passou
            const ehHoje = i === 0;
            const { hora, minuto } = horarioDaRecorrencia(t);
            const jaPassouHoje = agora.getHours() > hora
                || (agora.getHours() === hora && agora.getMinutes() >= minuto);
            if (!ehHoje || jaPassouHoje) {
                return recurringDateKey(d);
            }
        }
        d.setDate(d.getDate() - 1);
    }
    return null;
}

// Datas do ciclo que começa na ocorrência (AAAA-MM-DD): o início é o próprio
// dia do reinício e o vencimento é a véspera do próximo reinício — ou seja, o
// prazo é o ciclo inteiro. Diária vence no mesmo dia; semanal de segunda
// vence no domingo; mensal do dia 5 vence no dia 4 do mês seguinte.
function datasDoCicloRecorrente(t, ocorrencia) {
    const [a, m, d] = ocorrencia.split('-').map(Number);
    const inicio = new Date(a, m - 1, d);
    const proxima = new Date(a, m - 1, d + 1);
    // 400 dias pelo mesmo motivo de ultimaOcorrenciaRecorrente()
    for (let i = 0; i < 400 && !dataBateComRecorrencia(t, proxima); i++) {
        proxima.setDate(proxima.getDate() + 1);
    }
    const vencimento = new Date(proxima.getFullYear(), proxima.getMonth(), proxima.getDate() - 1);
    return { startDate: recurringDateKey(inicio), dueDate: recurringDateKey(vencimento) };
}

// Frase curta descrevendo quando a tarefa reinicia ("Toda segunda-feira").
function descreveRecorrencia(t) {
    const hora = horarioDaRecorrenciaTexto(t);
    if (t.frequency === 'semanal') {
        const dia = RECURRING_WEEKDAYS.find(w => w.key === t.weekday);
        return `Toda ${dia ? dia.label.toLowerCase() : 'segunda-feira'} às ${hora}`;
    }
    if (t.frequency === 'mensal') {
        return `Todo dia ${t.monthday || 1} do mês às ${hora}`;
    }
    return `Todo dia às ${hora}`;
}

function toggleRecurringCard(cardId, ligado) {
    const rec = ensureRecurringState();
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card) return;

    if (ligado) {
        if (!isRecurringCard(cardId)) {
            const pessoa = (state.people || []).find(p => p.id === card.personId);
            // Coluna de volta: a coluna onde a tarefa vive. Se ela estiver
            // parada numa aba de "Concluído", usa a coluna que está aberta no
            // modal (foi por ela que a pessoa chegou até esta tarefa); se nem
            // isso der, fica null e aparece o seletor "Na coluna" na tela.
            let homePersonId = null;
            if (pessoa && !pessoa.isDone) {
                homePersonId = card.personId;
            } else {
                const aberta = (state.people || []).find(p => p.id === recurringSelectedPersonId && !p.isDone);
                if (aberta) homePersonId = aberta.id;
            }
            rec.tasks.push({
                cardId,
                homePersonId,
                targetStatus: 'todo',
                frequency: 'diaria',
                resetHour: RECURRING_RESET_HOUR,
                resetMinute: RECURRING_RESET_MINUTE,
                // Nasce já "reiniciada hoje" pra não disparar no mesmo instante
                // em que foi marcada — o primeiro reinício é na próxima data.
                lastResetDate: recurringDateKey()
            });
            logAudit(`"${card.title}" virou tarefa recorrente (volta pra Fazendo todo dia às ${horarioDaRecorrenciaTexto(null)})`);
        }
    } else {
        rec.tasks = rec.tasks.filter(t => t.cardId !== cardId);
        logAudit(`"${card.title}" deixou de ser tarefa recorrente`);
    }

    saveState();
    renderRecurringTasksList();
}

// Roda o reinício diário, se já estiver na hora e ainda não tiver rodado hoje.
function runRecurringResetIfDue() {
    if (!QUADRO_COMO_PLANEJAMENTO) return;
    if (carregamentoIncompleto) return; // cópia local velha — espera o servidor
    if (!state || !Array.isArray(state.cards) || !Array.isArray(state.people)) return;
    // Quem só observa não escreve no servidor — o reinício acontece assim que
    // alguém que edita abrir o quadro.
    if (isObserver) return;
    // Quadro ainda não carregou de verdade: não mexe em nada (senão a limpeza
    // de tarefas órfãs abaixo apagaria a lista achando que os post-its sumiram).
    if (state.cards.length === 0) return;

    const rec = ensureRecurringState();
    const agora = new Date();
    const hoje = recurringDateKey(agora);

    // Não existe mais um corte de horário pro quadro inteiro: cada tarefa tem
    // o próprio horário, então quem decide é ultimaOcorrenciaRecorrente().

    // Tira da lista as tarefas cujo post-it foi excluído
    const antes = rec.tasks.length;
    rec.tasks = rec.tasks.filter(t => state.cards.some(c => c.id === t.cardId));
    let mudouAlgo = rec.tasks.length !== antes;

    let movidas = 0;

    rec.tasks.forEach(t => {
        const card = state.cards.find(c => c.id === t.cardId);
        if (!card) return;

        // Cada tarefa tem a própria agenda (frequência + horário) e a própria
        // data de último reinício — uma semanal não impede a diária de rodar.
        const ocorrencia = ultimaOcorrenciaRecorrente(t, agora);
        if (!ocorrencia) return;
        if (t.lastResetDate && t.lastResetDate >= ocorrencia) return;

        const pessoaAtual = state.people.find(p => p.id === card.personId);
        const estaNumaAbaConcluido = !!(pessoaAtual && pessoaAtual.isDone);

        // Enquanto a tarefa NÃO está numa aba de "Concluído", a coluna onde
        // ela vive é a origem. Atualizar aqui mantém o caminho de volta certo
        // mesmo que a tarefa tenha sido passada pra outra pessoa no meio.
        if (!estaNumaAbaConcluido) t.homePersonId = card.personId;

        const estaConcluida = estaNumaAbaConcluido || card.status === 'done';
        if (!estaConcluida) return;

        // Pra onde volta: a coluna de origem (se ainda existir e não for uma
        // aba de "Concluído"); se estava só na raia "Concluída", continua na
        // mesma coluna e muda só de raia.
        let destino = card.personId;
        if (estaNumaAbaConcluido) {
            const origem = state.people.find(p => p.id === t.homePersonId && !p.isDone);
            if (!origem) return; // coluna de origem sumiu — deixa quieto
            destino = origem.id;
        }

        // Desmarca o checklist. Sem isso a tarefa voltaria pra "Fazendo" já
        // 100% concluída e, com a automação "mover ao concluir" ligada, seria
        // jogada de volta pra "Concluída" no mesmo instante.
        const tinhaMarcado = (card.checklist || []).some(
            item => item.checked || (item.subItems || []).some(sub => sub.checked)
        );
        if (tinhaMarcado) {
            card.checklist.forEach(item => {
                item.checked = false;
                (item.subItems || []).forEach(sub => { sub.checked = false; });
            });
        }

        // Raia escolhida no modal (Fazendo por padrão, pra quem marcou antes
        // do seletor existir ou não mexeu nele).
        const raiaDestino = t.targetStatus || 'todo';
        moveCard(card.id, destino, raiaDestino);

        // Atualiza início e vencimento pro novo ciclo — sem isso a tarefa
        // voltava com o prazo do ciclo anterior e já aparecia atrasada.
        const ciclo = datasDoCicloRecorrente(t, ocorrencia);
        card.startDate = ciclo.startDate;
        card.dueDate = ciclo.dueDate;

        // moveCard só grava coluna/raia/conclusão; datas e checklist vão no
        // salvamento completo (sempre DEPOIS do moveCard — ver drop()).
        persistCard(card);

        // Guarda a DATA DA OCORRÊNCIA, não a data de hoje. Faz diferença pra
        // horário tardio: numa tarefa das 23:00 rodando atrasada às 02:00 do
        // dia seguinte, marcar "hoje" faria o quadro achar que a execução
        // desta noite já aconteceu, e ela seria pulada.
        t.lastResetDate = ocorrencia;
        mudouAlgo = true;
        movidas++;
    });

    // Tarefa vencida mas que não estava concluída também precisa marcar a
    // ocorrência, senão ficaria "vencida" pra sempre e seria reavaliada a
    // cada minuto.
    rec.tasks.forEach(t => {
        const ocorrencia = ultimaOcorrenciaRecorrente(t, agora);
        if (ocorrencia && (!t.lastResetDate || t.lastResetDate < ocorrencia)) {
            t.lastResetDate = ocorrencia;
            mudouAlgo = true;
        }
    });

    rec.lastResetDate = hoje; // mantido só pra compatibilidade com dados antigos

    if (movidas > 0) {
        logAudit(`Tarefas recorrentes: ${movidas} tarefa(s) reiniciadas automaticamente`);
        renderBoard();
        showToast(`${movidas} tarefa(s) recorrente(s) foram reiniciadas`, 'success');
    } else if (mudouAlgo) {
        saveState();
    }

    if (mudouAlgo) renderRecurringTasksList();
}

// Raias pra onde uma tarefa recorrente pode voltar. É a mesma lista de raias
// de uma coluna de pessoa (ver renderColumn), menos "Concluída" — voltar pra
// "Concluída" não faria a tarefa recomeçar, que é o objetivo.
const RECURRING_TARGET_LANES = [
    { key: 'todo', label: 'Fazendo' },
    { key: 'afazer', label: 'A Fazer' },
    { key: 'testing', label: 'Em Teste' },
    { key: 'paused', label: 'Pausado' }
];

const RECURRING_LANE_LABELS = { afazer: 'A Fazer', todo: 'Fazendo', testing: 'Em Teste', paused: 'Pausado', done: 'Concluída' };

// Qual pessoa/coluna está aberta no modal. null = está na tela de escolher
// a pessoa. Fica só na memória do navegador (não vai pro state) porque é
// navegação de tela, não configuração do quadro.
let recurringSelectedPersonId = null;

// Muda a raia pra onde a tarefa volta todo dia.
function setRecurringTargetStatus(cardId, status) {
    const rec = ensureRecurringState();
    const tarefa = rec.tasks.find(t => t.cardId === cardId);
    if (!tarefa) return;
    tarefa.targetStatus = status;

    const card = (state.cards || []).find(c => c.id === cardId);
    const rotulo = RECURRING_LANE_LABELS[status] || status;
    logAudit(`Tarefa recorrente "${card ? card.title : cardId}" passou a voltar para a raia ${rotulo}`);
    saveState();
    renderRecurringTasksList();
}

// Muda a coluna pra onde a tarefa volta. Só aparece na tela quando a tarefa
// está parada numa aba de "Concluído" (aí não dá pra adivinhar a origem).
function setRecurringHomePerson(cardId, personId) {
    const rec = ensureRecurringState();
    const tarefa = rec.tasks.find(t => t.cardId === cardId);
    if (!tarefa) return;
    tarefa.homePersonId = personId || null;

    const pessoa = (state.people || []).find(p => p.id === personId);
    const card = (state.cards || []).find(c => c.id === cardId);
    logAudit(`Tarefa recorrente "${card ? card.title : cardId}" passou a voltar para a coluna ${pessoa ? pessoa.name : '(nenhuma)'}`);
    saveState();
    renderRecurringTasksList();
}

// Troca a frequência (diária / semanal / mensal) de uma tarefa recorrente.
function setRecurringFrequency(cardId, frequency) {
    const rec = ensureRecurringState();
    const tarefa = rec.tasks.find(t => t.cardId === cardId);
    if (!tarefa) return;

    tarefa.frequency = frequency;
    // Preenche o dia com um padrão razoável ao trocar de frequência, senão a
    // regra ficaria sem o dado que ela precisa pra saber quando disparar.
    if (frequency === 'semanal' && typeof tarefa.weekday !== 'number') tarefa.weekday = 1;
    if (frequency === 'mensal' && typeof tarefa.monthday !== 'number') tarefa.monthday = 1;
    // Reinicia a contagem a partir de hoje: trocar a regra não deve fazer a
    // tarefa disparar de imediato por causa de uma data velha.
    tarefa.lastResetDate = recurringDateKey();

    const card = (state.cards || []).find(c => c.id === cardId);
    logAudit(`Tarefa recorrente "${card ? card.title : cardId}": ${descreveRecorrencia(tarefa)}`);
    saveState();
    renderRecurringTasksList();
}

// Dia da semana de uma tarefa semanal (0 = domingo … 6 = sábado).
function setRecurringWeekday(cardId, weekday) {
    const rec = ensureRecurringState();
    const tarefa = rec.tasks.find(t => t.cardId === cardId);
    if (!tarefa) return;

    tarefa.weekday = weekday;
    tarefa.lastResetDate = recurringDateKey();

    const card = (state.cards || []).find(c => c.id === cardId);
    logAudit(`Tarefa recorrente "${card ? card.title : cardId}": ${descreveRecorrencia(tarefa)}`);
    saveState();
    renderRecurringTasksList();
}

// Dia do mês de uma tarefa mensal (1 a 31; meses curtos caem no último dia).
function setRecurringMonthday(cardId, monthday) {
    const rec = ensureRecurringState();
    const tarefa = rec.tasks.find(t => t.cardId === cardId);
    if (!tarefa) return;

    tarefa.monthday = monthday;
    tarefa.lastResetDate = recurringDateKey();

    const card = (state.cards || []).find(c => c.id === cardId);
    logAudit(`Tarefa recorrente "${card ? card.title : cardId}": ${descreveRecorrencia(tarefa)}`);
    saveState();
    renderRecurringTasksList();
}

// Horário em que a tarefa reinicia. Recebe o texto do <input type="time">
// ("07:00"); valor vazio ou torto cai no padrão, pra nunca deixar a tarefa
// com um horário que o agendador não saiba interpretar.
function setRecurringTime(cardId, valor) {
    const rec = ensureRecurringState();
    const tarefa = rec.tasks.find(t => t.cardId === cardId);
    if (!tarefa) return;

    const partes = (valor || '').split(':');
    let hora = parseInt(partes[0], 10);
    let minuto = parseInt(partes[1], 10);
    if (!Number.isInteger(hora) || hora < 0 || hora > 23) hora = RECURRING_RESET_HOUR;
    if (!Number.isInteger(minuto) || minuto < 0 || minuto > 59) minuto = RECURRING_RESET_MINUTE;

    tarefa.resetHour = hora;
    tarefa.resetMinute = minuto;
    // Reinicia a contagem a partir de hoje: mudar o horário não deve fazer a
    // tarefa disparar de imediato por causa de uma ocorrência já vencida.
    tarefa.lastResetDate = recurringDateKey();

    const card = (state.cards || []).find(c => c.id === cardId);
    logAudit(`Tarefa recorrente "${card ? card.title : cardId}": ${descreveRecorrencia(tarefa)}`);
    saveState();
    renderRecurringTasksList();
}

// Tarefas que aparecem debaixo de uma pessoa: as que estão na coluna dela
// agora, mais as que já são recorrentes e têm essa coluna como origem (o caso
// da tarefa que foi arrastada pra uma aba de "Concluído" e mora lá até a
// virada do dia).
function getCardsDaPessoaParaRecorrencia(personId) {
    const rec = ensureRecurringState();
    return (state.cards || []).filter(c => {
        if (c.archived) return false;
        if (c.personId === personId) return true;
        const tarefa = rec.tasks.find(t => t.cardId === c.id);
        return !!(tarefa && tarefa.homePersonId === personId);
    });
}

function renderRecurringTasksList() {
    const list = document.getElementById('recurringTasksList');
    if (!list) return;

    const rec = ensureRecurringState();
    const buscaEl = document.getElementById('recurringTasksSearch');
    const termo = (buscaEl ? buscaEl.value : '').trim().toLowerCase();

    const statusEl = document.getElementById('recurringTasksStatus');
    if (statusEl) {
        const ultima = rec.lastResetDate ? rec.lastResetDate.split('-').reverse().join('/') : '—';
        statusEl.innerHTML = `Recorrentes agora: <strong>${rec.tasks.length}</strong> · Último reinício: <strong>${ultima}</strong>`;
    }

    // A pessoa escolhida pode ter sido excluída por outra pessoa enquanto o
    // modal estava aberto — nesse caso volta pra tela de escolher.
    if (recurringSelectedPersonId && !(state.people || []).some(p => p.id === recurringSelectedPersonId)) {
        recurringSelectedPersonId = null;
    }

    const voltarBtn = document.getElementById('recurringBackBtn');
    const crumbEl = document.getElementById('recurringCrumbLabel');

    if (!recurringSelectedPersonId) {
        if (voltarBtn) voltarBtn.style.display = 'none';
        if (crumbEl) crumbEl.textContent = 'Escolha a pessoa';
        if (buscaEl) buscaEl.placeholder = 'Digite parte do nome da pessoa...';
        renderRecurringPeoplePicker(list, termo);
        return;
    }

    const pessoa = state.people.find(p => p.id === recurringSelectedPersonId);
    if (voltarBtn) voltarBtn.style.display = 'inline-flex';
    if (crumbEl) crumbEl.textContent = `Tarefas de ${pessoa.name}`;
    if (buscaEl) buscaEl.placeholder = 'Digite parte do título da tarefa...';
    renderRecurringCardsDaPessoa(list, pessoa, termo);
}

// TELA 1 — escolher a pessoa (ou a aba de "Concluído")
function renderRecurringPeoplePicker(list, termo) {
    const rec = ensureRecurringState();

    // Mesma ordem do quadro: pessoas primeiro, abas de "Concluído" no fim.
    const pessoas = [
        ...(state.people || []).filter(p => !p.isDone),
        ...(state.people || []).filter(p => p.isDone)
    ].filter(p => !termo || (p.name || '').toLowerCase().includes(termo));

    if (pessoas.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma pessoa encontrada.</p>';
        return;
    }

    list.innerHTML = pessoas.map(p => {
        const cards = getCardsDaPessoaParaRecorrencia(p.id);
        const recorrentes = cards.filter(c => rec.tasks.some(t => t.cardId === c.id)).length;
        const avatar = p.isDone
            ? '<span class="recurring-person-avatar recurring-person-avatar-done"><i class="fa-solid fa-check"></i></span>'
            : (p.avatarUrl
                ? `<img src="${escapeHtml(p.avatarUrl)}" class="recurring-person-avatar" alt="${escapeHtml(p.name)}">`
                : `<span class="recurring-person-avatar">${escapeHtml(getInitials(p.name))}</span>`);
        return `
            <button type="button" class="recurring-person-row" data-recurring-person="${escapeHtml(p.id)}">
                ${avatar}
                <span class="recurring-task-text">
                    <span class="recurring-task-title">${escapeHtml(p.name)}</span>
                    <span class="recurring-task-where">${cards.length} tarefa(s)${recorrentes > 0 ? ` · ${recorrentes} recorrente(s)` : ''}</span>
                </span>
                ${recorrentes > 0 ? '<span class="recurring-task-badge"><i class="fa-solid fa-rotate"></i></span>' : ''}
                <i class="fa-solid fa-angle-right recurring-person-chevron"></i>
            </button>
        `;
    }).join('');

    list.querySelectorAll('button[data-recurring-person]').forEach(btn => {
        btn.addEventListener('click', () => {
            recurringSelectedPersonId = btn.dataset.recurringPerson;
            const busca = document.getElementById('recurringTasksSearch');
            if (busca) busca.value = ''; // o termo era pra filtrar nomes, não títulos
            renderRecurringTasksList();
        });
    });
}

// TELA 2 — tarefas da pessoa escolhida
function renderRecurringCardsDaPessoa(list, pessoa, termo) {
    const rec = ensureRecurringState();

    const cards = getCardsDaPessoaParaRecorrencia(pessoa.id)
        .filter(c => !termo || (c.title || '').toLowerCase().includes(termo))
        .sort((a, b) => {
            // Recorrentes primeiro, depois por título
            const ra = isRecurringCard(a.id) ? 0 : 1;
            const rb = isRecurringCard(b.id) ? 0 : 1;
            if (ra !== rb) return ra - rb;
            return (a.title || '').localeCompare(b.title || '', 'pt-BR');
        });

    if (cards.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma tarefa nessa coluna.</p>';
        return;
    }

    const colunasDeVolta = (state.people || []).filter(p => !p.isDone);

    list.innerHTML = cards.map(card => {
        const tarefa = rec.tasks.find(t => t.cardId === card.id);
        const marcado = !!tarefa;
        const alvo = (tarefa && tarefa.targetStatus) || 'todo';

        const pessoaAtual = (state.people || []).find(p => p.id === card.personId);
        const estaNumaAbaConcluido = !!(pessoaAtual && pessoaAtual.isDone);
        const ondeEsta = estaNumaAbaConcluido
            ? `Agora em: ${escapeHtml(pessoaAtual.name)}`
            : `Agora em: ${RECURRING_LANE_LABELS[card.status || 'todo'] || 'Fazendo'}`;

        // Frase da agenda ("Toda segunda-feira às 07:00"), embaixo do título
        const linhaAgenda = marcado
            ? `<span class="recurring-task-schedule"><i class="fa-solid fa-clock-rotate-left"></i> ${escapeHtml(descreveRecorrencia(tarefa))}</span>`
            : '';

        // Com que frequência se repete
        const seletorFrequencia = marcado ? `
            <span class="recurring-task-target">
                <label>Repete</label>
                <select data-recurring-freq="${escapeHtml(card.id)}" ${isObserver ? 'disabled' : ''}>
                    ${RECURRING_FREQUENCIES.map(f => `<option value="${f.key}" ${f.key === (tarefa.frequency || 'diaria') ? 'selected' : ''}>${f.label}</option>`).join('')}
                </select>
            </span>
        ` : '';

        // Em que dia — só aparece nas frequências que precisam escolher um dia.
        // Na diária não há o que escolher (é todo dia).
        let seletorQuando = '';
        if (marcado && tarefa.frequency === 'semanal') {
            seletorQuando = `
                <span class="recurring-task-target">
                    <label>No dia</label>
                    <select data-recurring-weekday="${escapeHtml(card.id)}" ${isObserver ? 'disabled' : ''}>
                        ${RECURRING_WEEKDAYS.map(w => `<option value="${w.key}" ${w.key === (typeof tarefa.weekday === 'number' ? tarefa.weekday : 1) ? 'selected' : ''}>${w.label}</option>`).join('')}
                    </select>
                </span>
            `;
        } else if (marcado && tarefa.frequency === 'mensal') {
            const diaEscolhido = typeof tarefa.monthday === 'number' ? tarefa.monthday : 1;
            const opcoesDia = Array.from({ length: 31 }, (_, i) => i + 1)
                .map(d => `<option value="${d}" ${d === diaEscolhido ? 'selected' : ''}>Dia ${d}</option>`).join('');
            seletorQuando = `
                <span class="recurring-task-target">
                    <label>No dia</label>
                    <select data-recurring-monthday="${escapeHtml(card.id)}" ${isObserver ? 'disabled' : ''}>${opcoesDia}</select>
                </span>
            `;
        }

        // Horário do reinício — vale pras três frequências (numa diária é
        // "todo dia a esta hora"; numa semanal/mensal, a hora do dia marcado).
        const seletorHorario = marcado ? `
            <span class="recurring-task-target">
                <label>Às</label>
                <input type="time" class="recurring-time-input"
                       data-recurring-time="${escapeHtml(card.id)}"
                       value="${horarioDaRecorrenciaTexto(tarefa)}" ${isObserver ? 'disabled' : ''}>
            </span>
        ` : '';

        // Seletor de raia: só faz sentido depois de marcada como recorrente.
        const seletorRaia = marcado ? `
            <span class="recurring-task-target">
                <label>Volta para</label>
                <select data-recurring-target="${escapeHtml(card.id)}" ${isObserver ? 'disabled' : ''}>
                    ${RECURRING_TARGET_LANES.map(l => `<option value="${l.key}" ${l.key === alvo ? 'selected' : ''}>${l.label}</option>`).join('')}
                </select>
            </span>
        ` : '';

        // Seletor de coluna: só quando a tarefa está parada numa aba de
        // "Concluído". Nas outras vezes a coluna de volta é a própria coluna
        // onde a tarefa vive, então não tem o que escolher.
        const seletorColuna = (marcado && estaNumaAbaConcluido) ? `
            <span class="recurring-task-target">
                <label>Na coluna</label>
                <select data-recurring-home="${escapeHtml(card.id)}" ${isObserver ? 'disabled' : ''}>
                    <option value="">(escolha)</option>
                    ${colunasDeVolta.map(p => `<option value="${escapeHtml(p.id)}" ${p.id === tarefa.homePersonId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}
                </select>
            </span>
        ` : '';

        return `
            <div class="recurring-task-row${marcado ? ' is-recurring' : ''}">
                <label class="recurring-task-main">
                    <input type="checkbox" data-recurring-card="${escapeHtml(card.id)}" ${marcado ? 'checked' : ''} ${isObserver ? 'disabled' : ''}>
                    <span class="recurring-task-text">
                        <span class="recurring-task-title">${escapeHtml(card.title || '(sem título)')}</span>
                        <span class="recurring-task-where">${ondeEsta}</span>
                        ${linhaAgenda}
                    </span>
                </label>
                ${seletorFrequencia}
                ${seletorQuando}
                ${seletorHorario}
                ${seletorColuna}
                ${seletorRaia}
            </div>
        `;
    }).join('');

    list.querySelectorAll('input[data-recurring-card]').forEach(input => {
        input.addEventListener('change', () => {
            toggleRecurringCard(input.dataset.recurringCard, input.checked);
        });
    });

    list.querySelectorAll('select[data-recurring-target]').forEach(sel => {
        sel.addEventListener('change', () => {
            setRecurringTargetStatus(sel.dataset.recurringTarget, sel.value);
        });
    });

    list.querySelectorAll('select[data-recurring-home]').forEach(sel => {
        sel.addEventListener('change', () => {
            setRecurringHomePerson(sel.dataset.recurringHome, sel.value);
        });
    });

    list.querySelectorAll('select[data-recurring-freq]').forEach(sel => {
        sel.addEventListener('change', () => {
            setRecurringFrequency(sel.dataset.recurringFreq, sel.value);
        });
    });

    list.querySelectorAll('select[data-recurring-weekday]').forEach(sel => {
        sel.addEventListener('change', () => {
            setRecurringWeekday(sel.dataset.recurringWeekday, parseInt(sel.value, 10));
        });
    });

    list.querySelectorAll('select[data-recurring-monthday]').forEach(sel => {
        sel.addEventListener('change', () => {
            setRecurringMonthday(sel.dataset.recurringMonthday, parseInt(sel.value, 10));
        });
    });

    list.querySelectorAll('input[data-recurring-time]').forEach(inp => {
        inp.addEventListener('change', () => {
            setRecurringTime(inp.dataset.recurringTime, inp.value);
        });
    });
}

// Liga o botão e o modal. Só no Planejamento — nos outros quadros o botão
// continua escondido (é como ele nasce no HTML).
function setupTarefasRecorrentes() {
    if (!QUADRO_COMO_PLANEJAMENTO) return;

    const btn = document.getElementById('recurringTasksBtn');
    const modal = document.getElementById('recurringTasksModal');
    if (!btn || !modal) return;

    // Visível pra todo mundo que enxerga o quadro, não só pra Admin.
    btn.style.display = 'inline-flex';

    btn.addEventListener('click', () => {
        // Sempre abre na tela de escolher a pessoa
        recurringSelectedPersonId = null;
        const busca = document.getElementById('recurringTasksSearch');
        if (busca) busca.value = '';
        renderRecurringTasksList();
        modal.style.display = 'flex';
    });

    document.getElementById('closeRecurringTasksModalBtn').addEventListener('click', () => {
        modal.style.display = 'none';
    });

    // "Voltar" leva da lista de tarefas de volta pra lista de pessoas
    const voltarBtn = document.getElementById('recurringBackBtn');
    if (voltarBtn) {
        voltarBtn.addEventListener('click', () => {
            recurringSelectedPersonId = null;
            const busca = document.getElementById('recurringTasksSearch');
            if (busca) busca.value = '';
            renderRecurringTasksList();
        });
    }

    const busca = document.getElementById('recurringTasksSearch');
    if (busca) busca.addEventListener('input', renderRecurringTasksList);

    // Confere na abertura e de minuto em minuto. Um minuto é fino o bastante
    // pra quem já está com o quadro aberto às 07:00 ver a virada quase na
    // hora, e é barato (a checagem para na primeira linha quando o dia de
    // hoje já rodou).
    runRecurringResetIfDue();
    setInterval(runRecurringResetIfDue, 60 * 1000);
}

function extractMentionTokens(text) {
    const matches = text.match(/@([a-zA-ZÀ-ÿ0-9._-]+)/g) || [];
    return matches.map(m => m.slice(1).toLowerCase());
}

function addComment(cardId, author, text) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.comments.push({ author, text, date: Date.now() });
    persistComment(cardId, author, text);

    const tokens = extractMentionTokens(text);
    if (tokens.length > 0) {
        const allUsers = state.knownUsers || [];
        if (!state.mentions) state.mentions = [];

        tokens.forEach(token => {
            const matchedUser = allUsers.find(u => {
                const fullName = deriveNameFromEmail(u).toLowerCase().replace(/\s/g, '');
                const firstName = deriveNameFromEmail(u).toLowerCase().split(' ')[0];
                const emailPrefix = u.split('@')[0].toLowerCase();
                return fullName === token || firstName === token || emailPrefix === token || u.toLowerCase() === token;
            });
            if (matchedUser && matchedUser !== author) {
                state.mentions.push({
                    id: `mention_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    cardId,
                    cardTitle: card.title,
                    mentionedUser: matchedUser,
                    byUser: author,
                    ts: Date.now()
                });
            }
        });
        saveState();
    }
}

function toggleAssignee(cardId, userName) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    if (!card.assignees) card.assignees = [];
    const idx = card.assignees.indexOf(userName);
    if (idx === -1) {
        card.assignees.push(userName);
        showToast(`Você foi atribuído a "${card.title}"`, 'success');
    } else {
        card.assignees.splice(idx, 1);
        showToast(`Você foi removido de "${card.title}"`);
    }
    persistCard(card);
}

function archiveCard(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.archived = true;
    persistCard(card);
    logAudit(`Arquivou a tarefa "${card.title}"`);
}

function restoreCard(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    card.archived = false;
    persistCard(card);
    logAudit(`Restaurou a tarefa "${card.title}"`);
}

function deleteCardPermanently(cardId) {
    state.cards = state.cards.filter(c => c.id !== cardId);
    pendingCardDeletes.add(cardId);
    persistCardDelete(cardId);
}

function renderArchivedList() {
    const list = document.getElementById('archivedList');
    const archived = state.cards.filter(c => c.archived);

    if (archived.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.88rem;">Nenhum cartão arquivado.</p>';
        return;
    }

    list.innerHTML = '';
    archived.forEach(card => {
        const item = document.createElement('div');
        item.className = 'archived-item';
        item.innerHTML = `
            <div class="archived-item-info">
                <h4>${escapeHtml(card.title)}</h4>
                <p><i class="fa-solid fa-user"></i> ${escapeHtml(card.author)}</p>
            </div>
            <div class="archived-item-actions">
                <button type="button" class="btn-secondary" data-action="restore">Restaurar</button>
                <button type="button" class="btn-secondary" data-action="delete">Excluir</button>
            </div>
        `;
        item.querySelector('[data-action="restore"]').addEventListener('click', () => {
            restoreCard(card.id);
            renderArchivedList();
            renderBoard();
        });
        item.querySelector('[data-action="delete"]').addEventListener('click', () => {
            showConfirm('Excluir permanentemente este cartão? Essa ação não pode ser desfeita.', () => {
                deleteCardPermanently(card.id);
                renderArchivedList();
                renderBoard();
            });
        });
        list.appendChild(item);
    });
}

// ==========================================
// RENDERIZAÇÃO DO QUADRO (a partir do estado)
// ==========================================

function getFilters() {
    return {
        text: (document.getElementById('searchInput').value || '').toLowerCase().trim(),
        priority: document.getElementById('filterPriority').value,
        overdueOnly: document.getElementById('filterOverdue').checked,
        starredOnly: document.getElementById('filterStarred').checked,
        assignee: document.getElementById('filterAssignee') ? document.getElementById('filterAssignee').value : ''
    };
}

function isOverdue(card) {
    if (!card.dueDate) return false;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    return new Date(card.dueDate + 'T00:00:00') < today;
}

function isDueSoon(card) {
    if (!card.dueDate) return false;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const due = new Date(card.dueDate + 'T00:00:00');
    const diffDays = (due - today) / 86400000;
    return diffDays >= 0 && diffDays <= 2;
}

// ==========================================
// ALERTAS DE VENCIMENTO
// ==========================================

function isActiveCard(card) {
    if (card.archived) return false;
    const person = state.people.find(p => p.id === card.personId);
    if (person && person.isDone) return false;
    if (card.status === 'done') return false;
    return true;
}

function computeDueAlerts() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    const dayAfter = new Date(today); dayAfter.setDate(dayAfter.getDate() + 2);
    const isAdmin = getMemberRole(currentUserName) === 'Admin';

    const overdue = [], dueToday = [], dueTomorrow = [];

    state.cards.filter(isActiveCard).forEach(card => {
        if (!card.dueDate) return;
        if (!isAdmin && !(card.assignees || []).includes(currentUserName)) return;
        const due = new Date(card.dueDate + 'T00:00:00');
        if (due < today) overdue.push(card);
        else if (due.getTime() === today.getTime()) dueToday.push(card);
        else if (due.getTime() === tomorrow.getTime()) dueTomorrow.push(card);
    });

    return { overdue, dueToday, dueTomorrow };
}

function updateDueAlertsBadge() {
    const badge = document.getElementById('dueAlertsBadge');
    if (!badge) return;
    const { overdue, dueToday, dueTomorrow } = computeDueAlerts();
    const count = overdue.length + dueToday.length + dueTomorrow.length;
    if (count > 0) {
        badge.textContent = count;
        badge.style.display = 'inline-flex';
    } else {
        badge.style.display = 'none';
    }
}

function renderDueAlertsList() {
    const { overdue, dueToday, dueTomorrow } = computeDueAlerts();
    const container = document.getElementById('dueAlertsContent');

    function buildSection(title, cards, colorVar) {
        if (cards.length === 0) return '';
        const items = cards.map(c => {
            const person = state.people.find(p => p.id === c.personId);
            const assigneeNames = (c.assignees && c.assignees.length > 0)
                ? c.assignees.map(a => deriveNameFromEmail(a)).join(', ')
                : 'Sem responsável';
            const startDate = c.createdAt ? new Date(c.createdAt).toLocaleDateString('pt-BR') : '—';
            return `
                <div class="audit-item" style="cursor:pointer;" onclick="document.getElementById('dueAlertsModal').style.display='none'; openViewModal('${c.id}')">
                    <div class="audit-item-meta">
                        <span class="audit-item-user" style="color:${colorVar};">${escapeHtml(c.title)}</span>
                        <span><i class="fa-solid fa-user"></i> ${escapeHtml(assigneeNames)} — ${person ? escapeHtml(person.name) : ''}</span>
                    </div>
                    <div style="color:var(--text-muted); font-size:0.76rem; margin-top:0.2rem;">
                        <i class="fa-solid fa-circle-dot" style="color:#22c55e;"></i> Início: ${startDate} &nbsp;→&nbsp; <i class="fa-solid fa-calendar-days"></i> Prazo: ${formatDateBR(c.dueDate)}
                    </div>
                </div>
            `;
        }).join('');
        return `<div class="chart-section"><h4 style="color:${colorVar};">${title} (${cards.length})</h4>${items}</div>`;
    }

    const html =
        buildSection('Atrasados', overdue, 'var(--red)') +
        buildSection('Vence Hoje', dueToday, 'var(--gold)') +
        buildSection('Vence Amanhã', dueTomorrow, 'var(--text-primary)');

    container.innerHTML = html || '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma tarefa atrasada ou vencendo nos próximos dias. <i class="fa-solid fa-champagne-glasses"></i></p>';
}

function formatDateBR(dateStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
}

function cardMatchesFilters(card, filters) {
    if (filters.priority && card.priority !== filters.priority) return false;
    if (filters.overdueOnly && !isOverdue(card)) return false;
    if (filters.starredOnly && !card.starred) return false;

    if (filters.text) {
        const haystack = [
            card.title,
            card.author,
            ...(card.assignees || []),
            ...card.checklist.map(i => i.text)
        ].join(' ').toLowerCase();
        if (!haystack.includes(filters.text)) return false;
    }

    if (filters.assignee && !(card.assignees || []).includes(filters.assignee)) return false;

    return true;
}

function populateAssigneeFilter() {
    const select = document.getElementById('filterAssignee');
    if (!select) return;

    const currentValue = select.value;
    const allAssignees = new Set();
    state.cards.forEach(c => (c.assignees || []).forEach(a => allAssignees.add(a)));

    const sorted = [...allAssignees].sort((a, b) => deriveNameFromEmail(a).localeCompare(deriveNameFromEmail(b)));

    select.innerHTML = '<option value="">Responsável: Todos</option>' +
        sorted.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(deriveNameFromEmail(a))}</option>`).join('');

    if (sorted.includes(currentValue)) select.value = currentValue;
}

// ==========================================
// MODO FOCO — UMA PESSOA, RAIAS COMO COLUNAS
// ==========================================
// No quadro normal cada COLUNA é uma pessoa, e as raias (Fazendo, A Fazer…)
// ficam empilhadas dentro dela. Isso é bom pra ver a equipe inteira, mas
// ruim pra trabalhar: mover uma tarefa de raia é arrastar na vertical, dentro
// de um espaço apertado, com as outras raias amassadas.
//
// No modo foco o quadro gira: escolhida UMA pessoa, as raias DELA viram as
// colunas, lado a lado, do jeito que um kanban costuma ser. Arrastar entre
// "A Fazer" e "Fazendo" passa a ser um gesto horizontal, com a coluna inteira
// de altura disponível.
//
// É só um jeito de OLHAR: não muda nada nos dados. Por isso mora numa
// variável da tela e no localStorage (pra sobreviver a um F5 sem virar
// configuração compartilhada do quadro).

const FOCO_STORAGE_KEY = 'mse_foco_pessoa';

// Quem está em foco agora (id da pessoa), ou null pro quadro normal.
let focoNaPessoa = null;

// As raias que viram colunas no modo foco, na ordem da esquerda pra direita.
const FOCO_RAIAS = [
    { key: 'todo', label: 'Fazendo' },
    { key: 'afazer', label: 'A Fazer' },
    { key: 'testing', label: 'Em Teste' },
    { key: 'paused', label: 'Pausado' },
    { key: 'done', label: 'Concluída' }
];

function carregarFocoSalvo() {
    try {
        const salvo = localStorage.getItem(`${FOCO_STORAGE_KEY}_${CURRENT_DEPARTMENT}`);
        // Só restaura se a pessoa ainda existir: coluna excluída deixaria o
        // quadro preso num foco vazio, sem nada explicando o porquê.
        if (salvo && (state.people || []).some(p => p.id === salvo && !p.isDone)) {
            focoNaPessoa = salvo;
        }
    } catch (e) { /* sem localStorage: começa no quadro normal */ }
}

function entrarNoModoFoco(personId) {
    focoNaPessoa = personId;
    try { localStorage.setItem(`${FOCO_STORAGE_KEY}_${CURRENT_DEPARTMENT}`, personId); } catch (e) { /* segue sem lembrar */ }
    renderBoard();
    // Volta o quadro pro começo: entrando em foco, a rolagem horizontal de
    // antes não corresponde a nada na tela nova.
    const grid = document.getElementById('peopleGrid');
    if (grid) grid.scrollLeft = 0;
}

function sairDoModoFoco() {
    focoNaPessoa = null;
    try { localStorage.removeItem(`${FOCO_STORAGE_KEY}_${CURRENT_DEPARTMENT}`); } catch (e) { /* nada a limpar */ }
    renderBoard();
}

// Faixa no topo do quadro dizendo de quem é o foco, com a saída.
function renderBarraDeFoco() {
    const barra = document.getElementById('focoBar');
    if (!barra) return;

    if (!focoNaPessoa) {
        barra.style.display = 'none';
        barra.innerHTML = '';
        return;
    }

    const pessoa = (state.people || []).find(p => p.id === focoNaPessoa);
    barra.style.display = 'flex';
    barra.innerHTML = `
        <button type="button" class="foco-voltar" id="focoVoltarBtn">
            <i class="fa-solid fa-arrow-left"></i> Voltar ao quadro
        </button>
        <span class="foco-titulo">
            <i class="fa-solid fa-crosshairs"></i>
            Focado em <strong>${escapeHtml(pessoa ? pessoa.name : 'pessoa')}</strong>
        </span>
        <span class="foco-dica">as raias viraram colunas — arraste de lado pra mudar de status</span>
    `;
    document.getElementById('focoVoltarBtn').addEventListener('click', sairDoModoFoco);
}

// Monta uma coluna de RAIA (modo foco). Reaproveita os mesmos ids que o
// quadro normal usa (cards_<pessoa>__<raia>), então arrastar, soltar e
// contar continuam funcionando sem nenhuma adaptação.
function buildColunaDeRaia(person, lane) {
    const col = document.createElement('div');
    col.className = `column column-foco column-foco-${lane.key}`;
    col.id = `fococol_${person.id}__${lane.key}`;

    col.innerHTML = `
        <div class="column-header">
            <div class="column-person-header">
                <span class="foco-ponto foco-ponto-${lane.key}"></span>
                <h3>${lane.label}</h3>
            </div>
            <div class="column-header-actions">
                ${botaoFiltroDeRaia(`${person.id}__${lane.key}`, `${person.name} · ${lane.label}`)}
                <span class="card-count" id="count_${person.id}__${lane.key}">0</span>
            </div>
        </div>
        <div class="cards-container lane-container" id="cards_${person.id}__${lane.key}"
             ondragover="allowDrop(event)" ondrop="drop(event)"></div>
    `;
    return col;
}

function renderBoard() {
    populateAssigneeFilter();
    const grid = document.getElementById('peopleGrid');
    const altContainer = document.getElementById('alternateViewContainer');

    if (currentView !== 'kanban') {
        grid.style.display = 'none';
        altContainer.style.display = 'block';

        if (currentView === 'table') renderTableView(altContainer);
        else if (currentView === 'timeline') renderTimelineView(altContainer);
        else if (currentView === 'calendar') renderCalendarView(altContainer);

        updateArchivedCount();
        return;
    }

    grid.style.display = 'flex';
    altContainer.style.display = 'none';

    grid.innerHTML = '';
    const filters = getFilters();

    renderBarraDeFoco();
    grid.classList.toggle('is-foco', !!focoNaPessoa);

    // ---- MODO FOCO: as raias de UMA pessoa viram as colunas ----
    if (focoNaPessoa) {
        const pessoa = state.people.find(p => p.id === focoNaPessoa);
        if (!pessoa) {
            // A coluna foi excluída enquanto o foco estava ativo
            sairDoModoFoco();
            return;
        }

        FOCO_RAIAS.forEach(lane => {
            grid.appendChild(buildColunaDeRaia(pessoa, lane));
            const container = document.getElementById(`cards_${pessoa.id}__${lane.key}`);
            if (!container) return;
            preencherRaiaFiltrada(container, state.cards.filter(c =>
                c.personId === pessoa.id && !c.archived &&
                (c.status || 'todo') === lane.key &&
                cardMatchesFilters(c, filters)
            ), `${pessoa.id}__${lane.key}`);
        });

        updateCardCounts();
        updateArchivedCount();
        return;
    }

    // Colunas normais primeiro, abas de "Concluído" por último
    const orderedPeople = [
        ...state.people.filter(p => !p.isDone),
        ...state.people.filter(p => p.isDone)
    ];

    orderedPeople.forEach(person => {
        grid.appendChild(buildColumn(person));

        if (person.isDone) {
            const container = document.getElementById(`cards_${person.id}`);
            preencherRaiaFiltrada(container, state.cards.filter(c => c.personId === person.id && !c.archived && cardMatchesFilters(c, filters)), person.id);
        } else {
            ['afazer', 'todo', 'testing', 'paused', 'done'].forEach(status => {
                const container = document.getElementById(`cards_${person.id}__${status}`);
                if (!container) return;
                const cardsForLane = preencherRaiaFiltrada(container, state.cards.filter(c =>
                    c.personId === person.id && !c.archived &&
                    (c.status || 'todo') === status &&
                    cardMatchesFilters(c, filters)
                ), `${person.id}__${status}`);

                // "Em Espera" e "Concluído" minimizam sozinhos quando estão vazios,
                // dando mais espaço pra "A Fazer" mostrar mais post-its de uma vez.
                // Se o usuário já minimizou/expandiu essa raia manualmente (botão ▾),
                // a escolha dele tem prioridade sobre esse comportamento automático.
                const laneEl = container.closest('.lane');
                if (laneEl) {
                    const prefKey = `${person.id}__${status}`;
                    const manualPrefs = getLaneCollapsePrefs();
                    if (Object.prototype.hasOwnProperty.call(manualPrefs, prefKey)) {
                        laneEl.classList.toggle('lane-collapsed', manualPrefs[prefKey]);
                    } else if (status !== 'todo') {
                        laneEl.classList.toggle('lane-collapsed', cardsForLane.length === 0);
                    }
                }
            });
        }
    });

    updateCardCounts();
    updateArchivedCount();
}

// ==========================================
// VISUALIZAÇÃO: TABELA
// ==========================================

function renderTableView(container) {
    const filters = getFilters();
    const cards = state.cards.filter(c => !c.archived && cardMatchesFilters(c, filters));
    const personName = (id) => {
        const p = state.people.find(p => p.id === id);
        return p ? p.name : '—';
    };

    const rows = cards.map(card => {
        const progress = getProgress(card);
        const priorityLabel = { alta: 'Alta', media: 'Média', baixa: 'Baixa' }[card.priority] || '';
        const dueLabel = card.dueDate ? card.dueDate.split('-').reverse().join('/') : '—';
        return `
            <tr class="table-row-clickable" data-card-id="${card.id}">
                <td>${escapeHtml(card.title)}</td>
                <td>${escapeHtml(personName(card.personId))}</td>
                <td><span class="tag tag-priority-${card.priority}">${priorityLabel}</span></td>
                <td>${dueLabel}</td>
                <td>${progress.percent}%</td>
                <td>${escapeHtml(card.author)}</td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <table class="data-table">
            <thead>
                <tr><th>Título</th><th>Coluna</th><th>Prioridade</th><th>Prazo</th><th>Progresso</th><th>Autor</th></tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="6" style="color:var(--text-muted);">Nenhuma tarefa ainda.</td></tr>'}</tbody>
        </table>
    `;

    container.querySelectorAll('.table-row-clickable').forEach(row => {
        row.style.cursor = 'pointer';
        row.addEventListener('click', () => openViewModal(row.dataset.cardId));
    });
}

// ==========================================
// VISUALIZAÇÃO: CRONOGRAMA
// ==========================================

function renderTimelineView(container) {
    const filters = getFilters();
    const cards = state.cards.filter(c => !c.archived && cardMatchesFilters(c, filters));
    const withDate = cards.filter(c => c.dueDate).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const withoutDate = cards.filter(c => !c.dueDate);

    function buildRow(card) {
        const progress = getProgress(card);
        const dueLabel = card.dueDate ? card.dueDate.split('-').reverse().join('/') : 'Sem prazo';
        return `
            <div class="timeline-row" data-card-id="${card.id}">
                <span class="tag tag-priority-${card.priority}">${{ alta: 'Alta', media: 'Média', baixa: 'Baixa' }[card.priority]}</span>
                <span class="timeline-row-title">${escapeHtml(card.title)}</span>
                <span style="font-size:0.78rem; color:var(--text-muted); width:80px;">${dueLabel}</span>
                <span style="font-size:0.78rem; font-weight:700; width:40px; text-align:right;">${progress.percent}%</span>
            </div>
        `;
    }

    let html = '<div class="timeline-list">';
    if (withDate.length > 0) {
        html += '<p class="timeline-group-label">Com prazo definido</p>';
        html += withDate.map(buildRow).join('');
    }
    if (withoutDate.length > 0) {
        html += '<p class="timeline-group-label">Sem prazo</p>';
        html += withoutDate.map(buildRow).join('');
    }
    if (cards.length === 0) {
        html += '<p style="color:var(--text-muted);">Nenhuma tarefa ainda.</p>';
    }
    html += '</div>';

    container.innerHTML = html;
    container.querySelectorAll('.timeline-row').forEach(row => {
        row.addEventListener('click', () => openViewModal(row.dataset.cardId));
    });
}

// ==========================================
// VISUALIZAÇÃO: CALENDÁRIO
// ==========================================

function renderCalendarView(container) {
    const year = currentCalendarMonth.getFullYear();
    const month = currentCalendarMonth.getMonth();
    const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const cardsByDate = {};
    const filters = getFilters();
    state.cards.filter(c => !c.archived && c.dueDate && cardMatchesFilters(c, filters)).forEach(c => {
        (cardsByDate[c.dueDate] = cardsByDate[c.dueDate] || []).push(c);
    });

    let cells = '';
    for (let i = 0; i < startWeekday; i++) cells += '<div class="calendar-day is-empty"></div>';

    for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const dayCards = cardsByDate[dateStr] || [];
        const isToday = dateStr === todayStr;
        cells += `
            <div class="calendar-day ${isToday ? 'is-today' : ''}">
                <div class="calendar-day-number">${day}</div>
                ${dayCards.map(c => `<div class="calendar-chip" data-card-id="${c.id}" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>`).join('')}
            </div>
        `;
    }

    container.innerHTML = `
        <div class="calendar-header">
            <button type="button" class="calendar-nav-btn" id="calPrevBtn">&larr;</button>
            <h3>${monthNames[month]} ${year}</h3>
            <button type="button" class="calendar-nav-btn" id="calNextBtn">&rarr;</button>
        </div>
        <div class="calendar-grid">
            <div class="calendar-weekday">Dom</div><div class="calendar-weekday">Seg</div><div class="calendar-weekday">Ter</div>
            <div class="calendar-weekday">Qua</div><div class="calendar-weekday">Qui</div><div class="calendar-weekday">Sex</div><div class="calendar-weekday">Sáb</div>
            ${cells}
        </div>
    `;

    container.querySelector('#calPrevBtn').addEventListener('click', () => {
        currentCalendarMonth = new Date(year, month - 1, 1);
        renderCalendarView(container);
    });
    container.querySelector('#calNextBtn').addEventListener('click', () => {
        currentCalendarMonth = new Date(year, month + 1, 1);
        renderCalendarView(container);
    });
    container.querySelectorAll('.calendar-chip').forEach(chip => {
        chip.addEventListener('click', () => openViewModal(chip.dataset.cardId));
    });
}

function updateArchivedCount() {
    const count = state.cards.filter(c => c.archived).length;
    const badge = document.getElementById('archivedCount');
    if (badge) badge.textContent = count > 0 ? count : '';
}

// ==========================================
// REGISTRO DE AUDITORIA
// ==========================================

function logAudit(description) {
    if (!state.auditLog) state.auditLog = [];
    state.auditLog.unshift({
        ts: Date.now(),
        user: currentUserName,
        description
    });
    if (state.auditLog.length > 200) state.auditLog.length = 200;
    saveState();
}

function renderAuditList() {
    const list = document.getElementById('auditList');
    if (!state.auditLog || state.auditLog.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.85rem;">Nenhuma alteração registrada ainda.</p>';
        return;
    }

    list.innerHTML = state.auditLog.slice(0, 100).map(entry => {
        const date = new Date(entry.ts);
        const dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        return `
            <div class="audit-item">
                <div class="audit-item-meta">
                    <span class="audit-item-user">${escapeHtml(entry.user || 'Desconhecido')}</span>
                    <span>${dateStr}</span>
                </div>
                <div>${escapeHtml(entry.description)}</div>
            </div>
        `;
    }).join('');
}

function getInitials(name) {
    const parts = name.trim().split(/\s+/);
    return parts.length > 1 ? (parts[0][0] + parts[1][0]).toUpperCase() : name.slice(0, 2).toUpperCase();
}

// ---------- Minimizar raia manualmente (botão ▾ no header de cada raia) ----------
// Lembra a escolha do usuário por pessoa+raia entre acessos (mesmo padrão do
// botão "Busca e Filtros", que usa localStorage).
// ==========================================
// FILTRO DE CADA RAIA (pelo log de movimentação)
// ==========================================
// Cada raia (Fazendo, A Fazer, Em Teste, Pausado, Concluída) e cada aba de
// "Concluído" tem o próprio filtro: ordenar pela data em que o post-it ENTROU
// ali (mais recente/mais antigo) e mostrar só quem entrou num período (esta
// semana, mês passado, uma semana/mês escolhido, entre duas datas...).
// A data vem do log de movimentação gravado pelo servidor (card_moves) — não
// depende da data de término. Post-its que não foram movidos desde que o log
// começou caem na data de conclusão (raia concluída) ou de criação.
// O filtro é só de visualização: fica guardado neste navegador, por raia.

const LANE_FILTER_STORAGE_KEY = 'mse_lane_filters';
let laneFiltersCache = null;

function getLaneFilters() {
    if (laneFiltersCache) return laneFiltersCache;
    try {
        laneFiltersCache = JSON.parse(localStorage.getItem(`${LANE_FILTER_STORAGE_KEY}_${CURRENT_DEPARTMENT}`) || '{}') || {};
    } catch (e) {
        laneFiltersCache = {};
    }
    return laneFiltersCache;
}

function setLaneFilter(key, filtro) {
    const filtros = getLaneFilters();
    if (filtro && (filtro.ordem || filtro.periodo)) filtros[key] = filtro;
    else delete filtros[key];
    try { localStorage.setItem(`${LANE_FILTER_STORAGE_KEY}_${CURRENT_DEPARTMENT}`, JSON.stringify(filtros)); } catch (e) { /* segue sem lembrar */ }
}

function filtroDeRaiaAtivo(key) {
    const f = getLaneFilters()[key];
    return !!(f && (f.ordem || f.periodo));
}

// Quando o post-it entrou na coluna/raia em que está agora.
function entradaNaRaia(card) {
    if (card.enteredLaneAt) return { ts: card.enteredLaneAt, origem: 'log' };
    const pessoa = state.people.find(p => p.id === card.personId);
    const concluido = card.status === 'done' || (pessoa && pessoa.isDone);
    if (concluido && card.completedAt) return { ts: card.completedAt, origem: 'conclusao' };
    return { ts: card.createdAt || null, origem: 'criacao' };
}

// Atualiza na hora a data de entrada quando o post-it muda de lugar aqui no
// navegador — o servidor grava o log de verdade e a próxima sincronização
// traz o valor dele.
function marcarEntradaNaRaia(card, pessoaAntes, statusAntes) {
    if (card.personId !== pessoaAntes || (card.status || 'todo') !== (statusAntes || 'todo')) {
        card.enteredLaneAt = Date.now();
    }
}

function inicioDoDia(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
// Semana começa na segunda-feira
function inicioDaSemana(d) {
    const x = inicioDoDia(d);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
}
function somarDias(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function dataLocalISO(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isoParaData(iso) { const [a, m, d] = iso.split('-').map(Number); return new Date(a, m - 1, d); }
function formatarDiaMes(d) { return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; }

// Devolve [início, fim) em ms do período escolhido, ou null se for "tudo".
function intervaloDoFiltroDeRaia(f) {
    const hoje = inicioDoDia(new Date());
    switch (f.periodo) {
        case 'hoje': return [hoje.getTime(), somarDias(hoje, 1).getTime()];
        case '7d': return [somarDias(hoje, -6).getTime(), somarDias(hoje, 1).getTime()];
        case '30d': return [somarDias(hoje, -29).getTime(), somarDias(hoje, 1).getTime()];
        case 'semana': {
            const ini = inicioDaSemana(hoje);
            return [ini.getTime(), somarDias(ini, 7).getTime()];
        }
        case 'semana_passada': {
            const ini = somarDias(inicioDaSemana(hoje), -7);
            return [ini.getTime(), somarDias(ini, 7).getTime()];
        }
        case 'mes': return [new Date(hoje.getFullYear(), hoje.getMonth(), 1).getTime(), new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1).getTime()];
        case 'mes_passado': return [new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1).getTime(), new Date(hoje.getFullYear(), hoje.getMonth(), 1).getTime()];
        case 'escolher_semana': {
            if (!f.semana) return null;
            const ini = isoParaData(f.semana);
            return [ini.getTime(), somarDias(ini, 7).getTime()];
        }
        case 'escolher_mes': {
            if (!f.mes) return null;
            const [a, m] = f.mes.split('-').map(Number);
            return [new Date(a, m - 1, 1).getTime(), new Date(a, m, 1).getTime()];
        }
        case 'datas': {
            if (!f.de && !f.ate) return null;
            return [
                f.de ? isoParaData(f.de).getTime() : -Infinity,
                f.ate ? somarDias(isoParaData(f.ate), 1).getTime() : Infinity
            ];
        }
        default: return null;
    }
}

// Aplica o filtro da raia (período + ordem) sobre os post-its dela. Sem
// ordem escolhida, segue a ordenação normal do quadro (sortCards).
function aplicarFiltroDeRaia(cards, key) {
    const f = getLaneFilters()[key];
    if (!f) return sortCards(cards);

    const intervalo = intervaloDoFiltroDeRaia(f);
    let lista = cards;
    if (intervalo) {
        lista = lista.filter(c => {
            const { ts } = entradaNaRaia(c);
            return ts !== null && ts >= intervalo[0] && ts < intervalo[1];
        });
    }

    if (f.ordem === 'recente' || f.ordem === 'antigo') {
        const dir = f.ordem === 'recente' ? -1 : 1;
        return [...lista].sort((a, b) => ((entradaNaRaia(a).ts || 0) - (entradaNaRaia(b).ts || 0)) * dir);
    }
    return sortCards(lista);
}

// Com filtro ativo, cada post-it da raia mostra a data usada no filtro —
// senão fica impossível conferir por que ele está (ou não) ali.
function anexarDataDeEntrada(el, card) {
    const { ts, origem } = entradaNaRaia(card);
    if (!ts) return;
    const d = new Date(ts);
    const rotulo = { log: 'Entrou aqui em', conclusao: 'Concluído em', criacao: 'Criado em' }[origem];
    const hora = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const linha = document.createElement('div');
    linha.className = 'postit-entrada';
    linha.title = origem === 'log'
        ? 'Data registrada no log de movimentação'
        : 'Sem registro de movimentação pra esta raia — usando a data de ' + (origem === 'conclusao' ? 'conclusão' : 'criação');
    linha.innerHTML = `<i class="fa-regular fa-clock"></i> ${rotulo} ${formatarDiaMes(d)}/${d.getFullYear()} ${hora}`;
    el.appendChild(linha);
}

// Monta os post-its de uma raia/aba já filtrados e ordenados.
function preencherRaiaFiltrada(container, cards, key) {
    const ativo = filtroDeRaiaAtivo(key);
    const lista = aplicarFiltroDeRaia(cards, key);
    lista.forEach(card => {
        const el = buildPostItElement(card);
        if (ativo) anexarDataDeEntrada(el, card);
        container.appendChild(el);
    });
    return lista;
}

function botaoFiltroDeRaia(key, label) {
    const ativo = filtroDeRaiaAtivo(key);
    return `<button type="button" class="lane-filter-btn${ativo ? ' is-active' : ''}" id="lanefilterbtn_${key}"
                title="${ativo ? 'Filtro ativo — clique pra ajustar' : 'Filtrar/ordenar por data de entrada'}"
                data-label="${escapeHtml(label)}"
                onclick="event.stopPropagation(); abrirFiltroDeRaia(this, '${key}')">
                <i class="fa-solid fa-filter"></i></button>`;
}

function fecharFiltroDeRaia() {
    const pop = document.getElementById('laneFilterPopover');
    if (pop) pop.remove();
    document.removeEventListener('mousedown', fecharFiltroDeRaiaAoClicarFora, true);
    document.removeEventListener('keydown', fecharFiltroDeRaiaComEsc, true);
}
function fecharFiltroDeRaiaAoClicarFora(e) {
    const pop = document.getElementById('laneFilterPopover');
    if (pop && !pop.contains(e.target) && !e.target.closest('.lane-filter-btn')) fecharFiltroDeRaia();
}
function fecharFiltroDeRaiaComEsc(e) {
    if (e.key === 'Escape') { e.preventDefault(); fecharFiltroDeRaia(); }
}

function abrirFiltroDeRaia(botao, key) {
    const jaAberto = document.getElementById('laneFilterPopover');
    const mesmaRaia = jaAberto && jaAberto.dataset.key === key;
    fecharFiltroDeRaia();
    if (mesmaRaia) return; // segundo clique no mesmo botão fecha

    const label = botao.dataset.label || '';
    const f = { ...(getLaneFilters()[key] || {}) };
    const hoje = new Date();

    // Últimas 12 semanas e 12 meses, pra escolher sem depender de
    // <input type="week/month"> (não funciona em todo navegador).
    const semanas = [];
    for (let i = 0; i < 12; i++) {
        const ini = somarDias(inicioDaSemana(hoje), -7 * i);
        const fim = somarDias(ini, 6);
        semanas.push({ valor: dataLocalISO(ini), rotulo: `${formatarDiaMes(ini)} a ${formatarDiaMes(fim)}/${fim.getFullYear()}` });
    }
    const meses = [];
    for (let i = 0; i < 12; i++) {
        const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
        const nome = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
        meses.push({ valor: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, rotulo: nome.charAt(0).toUpperCase() + nome.slice(1) });
    }

    const periodos = [
        ['', 'Qualquer data'],
        ['hoje', 'Hoje'],
        ['semana', 'Esta semana'],
        ['semana_passada', 'Semana passada'],
        ['7d', 'Últimos 7 dias'],
        ['mes', 'Este mês'],
        ['mes_passado', 'Mês passado'],
        ['30d', 'Últimos 30 dias'],
        ['escolher_semana', 'Escolher semana…'],
        ['escolher_mes', 'Escolher mês…'],
        ['datas', 'Entre datas…']
    ];

    const pop = document.createElement('div');
    pop.id = 'laneFilterPopover';
    pop.className = 'lane-filter-popover';
    pop.dataset.key = key;
    pop.innerHTML = `
        <div class="lfp-title"><i class="fa-solid fa-filter"></i> ${escapeHtml(label)}</div>
        <label class="lfp-label" for="lfpOrdem">Ordem</label>
        <select id="lfpOrdem" class="lfp-input">
            <option value="">Padrão do quadro</option>
            <option value="recente">Mais recente primeiro</option>
            <option value="antigo">Mais antigo primeiro</option>
        </select>
        <label class="lfp-label" for="lfpPeriodo">Entrou nesta raia</label>
        <select id="lfpPeriodo" class="lfp-input">
            ${periodos.map(([v, r]) => `<option value="${v}">${r}</option>`).join('')}
        </select>
        <select id="lfpSemana" class="lfp-input lfp-extra" data-para="escolher_semana">
            ${semanas.map(s => `<option value="${s.valor}">${s.rotulo}</option>`).join('')}
        </select>
        <select id="lfpMes" class="lfp-input lfp-extra" data-para="escolher_mes">
            ${meses.map(m => `<option value="${m.valor}">${m.rotulo}</option>`).join('')}
        </select>
        <div class="lfp-datas lfp-extra" data-para="datas">
            <label>De <input type="date" id="lfpDe" class="lfp-input"></label>
            <label>Até <input type="date" id="lfpAte" class="lfp-input"></label>
        </div>
        <div class="lfp-resumo" id="lfpResumo"></div>
        <div class="lfp-actions">
            <button type="button" class="lfp-btn" id="lfpLimpar">Limpar filtro</button>
            <button type="button" class="lfp-btn lfp-btn-primary" id="lfpFechar">Fechar</button>
        </div>
        <p class="lfp-nota">Usa o log de movimentação. Post-its que não foram movidos desde que o log começou usam a data de criação (ou de conclusão).</p>
    `;
    document.body.appendChild(pop);

    const campo = id => pop.querySelector('#' + id);
    campo('lfpOrdem').value = f.ordem || '';
    campo('lfpPeriodo').value = f.periodo || '';
    if (f.semana) campo('lfpSemana').value = f.semana;
    if (f.mes) campo('lfpMes').value = f.mes;
    campo('lfpDe').value = f.de || '';
    campo('lfpAte').value = f.ate || '';

    function mostrarCamposExtras() {
        const periodo = campo('lfpPeriodo').value;
        pop.querySelectorAll('.lfp-extra').forEach(el => { el.style.display = el.dataset.para === periodo ? '' : 'none'; });
    }

    function atualizarResumo() {
        const container = document.getElementById(`cards_${key}`);
        const resumo = campo('lfpResumo');
        if (!container || !filtroDeRaiaAtivo(key)) { resumo.textContent = ''; return; }
        const n = container.querySelectorAll('.postit').length;
        resumo.textContent = `${n} post-it${n === 1 ? '' : 's'} com esse filtro`;
    }

    function aplicar() {
        const periodo = campo('lfpPeriodo').value;
        const novo = { ordem: campo('lfpOrdem').value, periodo };
        if (periodo === 'escolher_semana') novo.semana = campo('lfpSemana').value;
        if (periodo === 'escolher_mes') novo.mes = campo('lfpMes').value;
        if (periodo === 'datas') { novo.de = campo('lfpDe').value; novo.ate = campo('lfpAte').value; }
        setLaneFilter(key, novo);
        mostrarCamposExtras();
        renderBoard();
        atualizarResumo();
    }

    ['lfpOrdem', 'lfpPeriodo', 'lfpSemana', 'lfpMes', 'lfpDe', 'lfpAte'].forEach(id => campo(id).addEventListener('change', aplicar));
    campo('lfpLimpar').addEventListener('click', () => {
        setLaneFilter(key, null);
        renderBoard();
        fecharFiltroDeRaia();
    });
    campo('lfpFechar').addEventListener('click', fecharFiltroDeRaia);
    mostrarCamposExtras();
    atualizarResumo();

    // Posiciona embaixo do botão, sem sair da tela
    const r = botao.getBoundingClientRect();
    const largura = pop.offsetWidth;
    const altura = pop.offsetHeight;
    let top = r.bottom + 6;
    if (top + altura > window.innerHeight - 12) top = Math.max(12, r.top - altura - 6);
    pop.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - largura - 12))}px`;
    pop.style.top = `${top}px`;

    document.addEventListener('mousedown', fecharFiltroDeRaiaAoClicarFora, true);
    document.addEventListener('keydown', fecharFiltroDeRaiaComEsc, true);
}

function getLaneCollapsePrefs() {
    try {
        return JSON.parse(localStorage.getItem('mse_lane_collapse_prefs') || '{}');
    } catch (e) {
        return {};
    }
}

function toggleLaneCollapse(personId, status) {
    const laneEl = document.getElementById(`lanewrap_${personId}__${status}`);
    if (!laneEl) return;

    const collapsed = !laneEl.classList.contains('lane-collapsed');
    laneEl.classList.toggle('lane-collapsed', collapsed);

    const prefs = getLaneCollapsePrefs();
    prefs[`${personId}__${status}`] = collapsed;
    localStorage.setItem('mse_lane_collapse_prefs', JSON.stringify(prefs));
}

function buildColumn(person) {
    const personId = person.id;
    const isDone = !!person.isDone;
    const column = document.createElement('div');
    column.className = isDone ? 'column column-done' : 'column';
    column.id = `col_${personId}`;
    column.draggable = true;
    column.dataset.personId = personId;

    column.addEventListener('dragstart', (e) => {
        if (e.target !== column) return; // deixa o drag do post-it (ou qualquer coisa interna) seguir normal
        if (column.dataset.dragFromHandle !== 'true') {
            e.preventDefault();
            return;
        }
        e.dataTransfer.setData('application/x-mse-column', personId);
        e.dataTransfer.effectAllowed = 'move';
        column.classList.add('column-dragging');
    });
    column.addEventListener('dragend', () => {
        delete column.dataset.dragFromHandle;
        column.classList.remove('column-dragging');
        document.querySelectorAll('.column.column-drop-target').forEach(c => c.classList.remove('column-drop-target'));
    });
    column.addEventListener('dragover', (e) => {
        if (e.dataTransfer.types.includes('application/x-mse-column')) {
            e.preventDefault();
            column.classList.add('column-drop-target');
        }
    });
    column.addEventListener('dragleave', () => column.classList.remove('column-drop-target'));
    column.addEventListener('drop', (e) => {
        if (!e.dataTransfer.types.includes('application/x-mse-column')) return;
        e.preventDefault();
        column.classList.remove('column-drop-target');
        const draggedId = e.dataTransfer.getData('application/x-mse-column');
        if (draggedId && draggedId !== personId) reorderColumns(draggedId, personId);
    });

    const deleteBtn = `<button class="delete-person-btn" title="Excluir Coluna" onclick="event.stopPropagation(); handleDeletePerson('${personId}')"><i class="fa-solid fa-trash"></i></button>`;

    let avatarHtml;
    if (isDone) {
        avatarHtml = `<span class="column-avatar-fallback column-avatar-done" onclick="openPersonModalForEdit('${personId}')"><i class="fa-solid fa-check"></i></span>`;
    } else if (person.avatarUrl) {
        avatarHtml = `<img src="${person.avatarUrl}" class="column-avatar" alt="${escapeHtml(person.name)}" onclick="openPersonModalForEdit('${personId}')">`;
    } else {
        avatarHtml = `<span class="column-avatar-fallback" onclick="openPersonModalForEdit('${personId}')">${getInitials(person.name)}</span>`;
    }

    // Botão de focar — só nas colunas de pessoa. Aba de "Concluído" não tem
    // raias, então não há o que abrir lado a lado.
    const focoBtn = isDone ? '' :
        `<button class="column-foco-btn" title="Focar em ${escapeHtml(person.name)} — abre as raias dela como colunas"
                 onclick="event.stopPropagation(); entrarNoModoFoco('${personId}')">
            <i class="fa-solid fa-crosshairs"></i><span class="column-foco-btn-texto">Focar</span>
        </button>`;

    const qtdResp = isDone ? 0 : responsaveisDaColuna(personId).length;
    const respBtn = isDone ? '' :
        `<button class="column-foco-btn column-resp-btn${qtdResp ? ' tem-resp' : ''}"
                 title="Responsáveis: quem recebe o aviso quando chega card da MIA nesta coluna${qtdResp ? ' (' + qtdResp + ')' : ''}"
                 onclick="event.stopPropagation(); abrirResponsaveisDaColuna('${personId}')">
            <i class="fa-solid fa-bell"></i>${qtdResp ? `<span>${qtdResp}</span>` : ''}
        </button>`;

    const noDash = !isDone && pessoaApareceNosDashboards(personId);
    const dashChave = isDone ? '' : `
        <label class="column-dash-toggle${noDash ? ' is-on' : ''}" onclick="event.stopPropagation();"
               title="${noDash ? 'Aparece nos dashboards — clique pra tirar' : 'Fora dos dashboards — clique pra voltar'}">
            <input type="checkbox" ${noDash ? 'checked' : ''} ${isObserver ? 'disabled' : ''}
                   onchange="alternarPessoaNosDashboards('${personId}', this.checked)">
            <span class="postit-dash-switch"></span>
            <span class="postit-dash-label">Dashboard</span>
        </label>`;

    const dragHandle = `<span class="column-drag-handle" title="Arraste aqui pra reordenar a coluna"><i class="fa-solid fa-grip-vertical"></i></span>`;
    const headerClickable = `<div class="column-person-header">${dragHandle}${avatarHtml}<h3 class="inline-editable" ondblclick="startInlineEditColumnName(event, '${personId}')">${escapeHtml(person.name)}</h3></div>`;

    let bodyHtml;
    if (isDone) {
        bodyHtml = `<div class="cards-container" id="cards_${personId}" ondragover="allowDrop(event)" ondrop="drop(event)"></div>`;
    } else {
        const lanes = [
            { key: 'todo', label: 'Fazendo' },
            { key: 'afazer', label: 'A Fazer' },
            { key: 'testing', label: 'Em Teste' },
            { key: 'paused', label: 'Pausado' },
            { key: 'done', label: 'Concluída' }
        ];
        bodyHtml = lanes.map(lane => `
            <div class="lane lane-${lane.key}" id="lanewrap_${personId}__${lane.key}" ondragover="allowDrop(event)" ondrop="drop(event)">
                <div class="lane-header">
                    <span class="lane-header-title">
                        <button type="button" class="lane-toggle-btn" onclick="toggleLaneCollapse('${personId}', '${lane.key}')" title="Minimizar/expandir raia">▾</button>
                        <span>${lane.label}</span>
                    </span>
                    <span class="lane-header-actions">
                        ${botaoFiltroDeRaia(`${personId}__${lane.key}`, `${person.name} · ${lane.label}`)}
                        <span class="lane-count" id="count_${personId}__${lane.key}">0</span>
                    </span>
                </div>
                <div class="cards-container lane-container" id="cards_${personId}__${lane.key}" ondragover="allowDrop(event)" ondrop="drop(event)"></div>
            </div>
        `).join('');
    }

    column.innerHTML = `
        <div class="column-header">
            ${headerClickable}
            <div class="column-header-actions">
                ${dashChave}
                ${respBtn}
                ${focoBtn}
                ${isDone ? botaoFiltroDeRaia(personId, person.name) : ''}
                <span class="card-count" id="count_${personId}">0</span>
                ${deleteBtn}
            </div>
        </div>
        ${bodyHtml}
    `;

    const handleEl = column.querySelector('.column-drag-handle');
    if (handleEl) {
        handleEl.addEventListener('mousedown', () => { column.dataset.dragFromHandle = 'true'; });
    }

    return column;
}

function reorderColumns(draggedId, targetId) {
    const draggedIdx = state.people.findIndex(p => p.id === draggedId);
    const targetIdx = state.people.findIndex(p => p.id === targetId);
    if (draggedIdx === -1 || targetIdx === -1) return;

    const [draggedPerson] = state.people.splice(draggedIdx, 1);
    const newTargetIdx = state.people.findIndex(p => p.id === targetId);
    state.people.splice(newTargetIdx, 0, draggedPerson);

    renderBoard();
    reorderPeopleOnServer(state.people.map(p => p.id));
    logAudit(`Reordenou as colunas do quadro`);
}

function handleDeletePerson(personId) {
    const person = state.people.find(p => p.id === personId);
    if (!person) return;

    showConfirm(`Tem certeza que deseja excluir "${person.name}" e suas tarefas? Essa ação não pode ser desfeita.`, () => {
        deletePerson(personId);
        renderBoard();
    });
}

// ==========================================
// DIÁLOGO DE CONFIRMAÇÃO E NOTIFICAÇÕES (TOASTS)
// ==========================================

function showConfirm(message, onConfirm, title) {
    const modal = document.getElementById('confirmModal');
    document.getElementById('confirmModalTitle').textContent = title || 'Tem certeza?';
    document.getElementById('confirmModalMessage').textContent = message;
    modal.style.display = 'flex';

    const okBtn = document.getElementById('confirmOkBtn');
    const cancelBtn = document.getElementById('confirmCancelBtn');

    const cleanup = () => {
        modal.style.display = 'none';
        okBtn.removeEventListener('click', handleOk);
        cancelBtn.removeEventListener('click', handleCancel);
    };
    const handleOk = () => { cleanup(); onConfirm(); };
    const handleCancel = () => { cleanup(); };

    okBtn.addEventListener('click', handleOk);
    cancelBtn.addEventListener('click', handleCancel);
}

function showToast(message, type) {
    const notifPref = localStorage.getItem(`mse_notifications_${currentUserName}`);
    if (notifPref === '0') return;

    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast${type ? ' toast-' + type : ''}`;
    // Mostra como TEXTO: título/nome de tarefa com "<script>" não pode virar
    // código. Só o ícone do começo (<i class="fa-...">) é montado de verdade,
    // e entidades já escapadas por quem chamou voltam a ser o caractere.
    let texto = String(message);
    const icone = /^<i class="(fa-[a-z]+ fa-[a-z0-9-]+)"><\/i>\s*/.exec(texto);
    if (icone) {
        const i = document.createElement('i');
        i.className = icone[1];
        toast.appendChild(i);
        toast.appendChild(document.createTextNode(' '));
        texto = texto.slice(icone[0].length);
    }
    const ENTIDADES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'" };
    toast.appendChild(document.createTextNode(texto.replace(/&(amp|lt|gt|quot|#39|#039);/g, m => ENTIDADES[m])));
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

// Toast com um botão "Desfazer" — dá uns segundos pra reverter uma exclusão
// antes do aviso sumir sozinho.
function showToastWithUndo(message, onUndo, seconds) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = 'toast toast-undo';

    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo-btn';
    undoBtn.innerHTML = '<i class="fa-solid fa-rotate-left"></i> Desfazer';
    undoBtn.addEventListener('click', () => {
        toast.remove();
        onUndo();
    });
    toast.appendChild(undoBtn);

    container.appendChild(toast);
    setTimeout(() => toast.remove(), (seconds || 6) * 1000);
}

function getProgress(card) {
    let total = 0;
    let done = 0;
    // Só as ATIVIDADES (itens de primeiro nível) contam na barra geral do
    // post-it. Os sub-itens ficam de fora de propósito: eles medem o andamento
    // DAQUELA atividade, não do post-it inteiro — senão uma atividade com 10
    // sub-itens pesaria 10x mais na barra do que outra sem nenhum.
    // O progresso dos sub-itens aparece por atividade (ver
    // getChecklistItemProgress, usado em buildChecklistItemRow).
    (card.checklist || []).forEach(item => {
        total++;
        if (item.checked) done++;
    });

    // Se a pessoa definiu uma porcentagem manual, ela manda — em vez do
    // cálculo automático baseado em quantos itens do checklist estão marcados.
    if (typeof card.manualProgress === 'number') {
        return { done, total, percent: card.manualProgress };
    }

    const percent = total > 0 ? Math.round((done / total) * 100) : 0;
    return { done, total, percent };
}

// Progresso de UMA atividade do checklist, contando só os sub-itens dela.
// Devolve null quando a atividade não tem sub-itens (aí não há o que mostrar).
function getChecklistItemProgress(item) {
    const subs = item.subItems || [];
    if (subs.length === 0) return null;
    const done = subs.filter(s => s.checked).length;
    return { done, total: subs.length, percent: Math.round((done / subs.length) * 100) };
}

function buildProgressBarHtml(progress, card) {
    if (progress.total === 0 && !card) return '';

    const isManual = card && typeof card.manualProgress === 'number';

    const modeRow = card ? `
        <div class="manual-progress-row">
            <select class="progress-mode-select" onchange="setProgressMode('${card.id}', this.value)">
                <option value="manual" ${isManual ? 'selected' : ''}>Definir manualmente</option>
                <option value="automatico" ${!isManual ? 'selected' : ''}>Automático (pelo checklist)</option>
            </select>
            ${isManual ? `
                <input type="number" min="0" max="100" step="1"
                    class="manual-progress-input"
                    value="${card.manualProgress}"
                    onfocus="this.select()"
                    onchange="setManualProgress('${card.id}', this.value)">
                <span>%</span>
            ` : ''}
            <span class="progress-launchers">
                <button type="button" class="float-launcher float-launcher-email" data-abrir-painel="email" title="Abrir o e-mail" style="display:none;"><i class="fa-solid fa-envelope"></i></button>
            </span>
        </div>
    ` : '';

    if (progress.total === 0) {
        return modeRow;
    }

    return `
        <div class="progress-wrap">
            <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${progress.percent}%"></div></div>
            <span class="progress-label">${progress.percent}% (${progress.done}/${progress.total})</span>
        </div>
        ${modeRow}
    `;
}

// Troca entre modo manual e automático. Ao trocar pra manual, começa com o
// valor atual calculado automaticamente, como ponto de partida.
function setProgressMode(cardId, mode) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    if (mode === 'automatico') {
        delete card.manualProgress;
    } else {
        card.manualProgress = getProgress(card).percent;
    }

    persistCard(card);
    document.getElementById('viewCardProgress').innerHTML = buildProgressBarHtml(getProgress(card), card);
    renderBoard();
}

// Define a porcentagem manual de um post-it (só tem efeito no modo manual —
// no modo automático, marcar/desmarcar itens do checklist é que decide).
function setManualProgress(cardId, value) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    let num = parseInt(value, 10);
    if (isNaN(num)) num = 0;
    num = Math.max(0, Math.min(100, num));
    card.manualProgress = num;

    persistCard(card);
    document.getElementById('viewCardProgress').innerHTML = buildProgressBarHtml(getProgress(card), card);
    renderBoard();
}

// ==========================================
// POSIÇÃO NUMERADA DENTRO DA RAIA (1, 2, 3...)
// ==========================================
// O número é a ordem de prioridade da tarefa dentro da raia em que ela está:
// a ordem manual (arrastar / campo "Posição" do post-it aberto), que é a
// mesma de card.position. Não muda com o "Ordenar" nem com o filtro da raia
// — esses só mudam a exibição, a prioridade continua a mesma.

// Post-its de uma raia na ordem manual. Numa aba de "Concluído" não há
// raias: vale a aba inteira.
function cardsDaRaiaEmOrdem(personId, status) {
    const pessoa = (state.people || []).find(p => p.id === personId);
    const semRaias = !!(pessoa && pessoa.isDone);
    return sortByPosition((state.cards || []).filter(c =>
        c.personId === personId && !c.archived &&
        (semRaias || (c.status || 'todo') === (status || 'todo'))
    ));
}

function posicaoNaRaia(card) {
    return cardsDaRaiaEmOrdem(card.personId, card.status).findIndex(c => c.id === card.id) + 1;
}

function valorDePosicao(c) {
    return typeof c.position === 'number' ? c.position : (c.createdAt || 0);
}

// Coloca o post-it na posição N (1 = primeiro) da raia em que ele JÁ está
// (chamar depois do moveCard). Grava sozinho no servidor.
function colocarNaPosicao(card, numero) {
    const outros = cardsDaRaiaEmOrdem(card.personId, card.status).filter(c => c.id !== card.id);
    const indice = Math.max(0, Math.min(outros.length, (parseInt(numero, 10) || 1) - 1));
    const antes = indice > 0 ? outros[indice - 1] : null;
    const depois = indice < outros.length ? outros[indice] : null;
    const pa = antes ? valorDePosicao(antes) : null;
    const pd = depois ? valorDePosicao(depois) : null;

    let nova;
    if (pa !== null && pd !== null) nova = (pa + pd) / 2;
    else if (pd !== null) nova = pd - 1;
    else if (pa !== null) nova = pa + 1;
    else nova = Date.now();

    // Vizinhos com o mesmo valor (post-its antigos, sem posição, criados no
    // mesmo instante) não deixam espaço no meio: renumera a raia inteira.
    const coube = (pa === null || nova > pa) && (pd === null || nova < pd);
    if (!coube) {
        const lista = [...outros];
        lista.splice(indice, 0, card);
        lista.forEach((c, i) => {
            const pos = (i + 1) * 1000;
            if (c.position !== pos) {
                c.position = pos;
                if (c.id !== card.id) persistCard(c);
            }
        });
    } else {
        card.position = nova;
    }
    persistCard(card);
}

// Cor do post-it pela prioridade: alta = vermelho, média = amarelo, baixa = verde.
const COR_POR_PRIORIDADE = { alta: 'red', media: 'yellow', baixa: 'green' };
function corDaPrioridade(prioridade) {
    return COR_POR_PRIORIDADE[prioridade] || 'yellow';
}

// Posição da tarefa nova no "A Fazer" da pessoa. Dá pra escolher no próprio
// formulário (campo "Posição no A Fazer" / botão "Ver lista"); quem não
// escolheu lá vê o popup com a lista logo depois de salvar. Sem escolher em
// nenhum dos dois, ela fica no fim.
let perguntarPosicaoAposSalvar = null;
let posicaoEscolhidaNoFormulario = false;

function preencherPosicaoDoFormulario() {
    const grupo = document.getElementById('cardPosicaoGroup');
    const sel = document.getElementById('cardPosicaoSelect');
    const verLista = document.getElementById('cardPosicaoVerLista');
    if (!grupo || !sel) return;
    const editando = !!document.getElementById('editingCardId').value;
    if (editando || isObserver) { grupo.style.display = 'none'; return; }
    grupo.style.display = '';

    const personId = document.getElementById('targetPersonSelect').value;
    const outros = cardsDaRaiaEmOrdem(personId, 'afazer');
    const total = outros.length + 1;
    let opcoes = '';
    for (let i = 1; i <= total; i++) {
        const rotulo = i === total
            ? `${i}º — no fim${total > 1 ? '' : ' (única tarefa)'}`
            : `${i}º — antes de "${outros[i - 1].title}"`;
        opcoes += `<option value="${i}" ${i === total ? 'selected' : ''}>${escapeHtml(rotulo)}</option>`;
    }
    sel.innerHTML = opcoes;
    sel.disabled = total === 1;
    if (verLista) verLista.style.display = total > 1 ? '' : 'none';
    posicaoEscolhidaNoFormulario = false;
}

// Popup com o "A Fazer" da pessoa em ordem e a tarefa nova destacada.
// aoSalvar(posicao) recebe a posição escolhida (1 = primeira).
function abrirListaDePosicao({ titulo, personId, ignorarId, inicial, aoSalvar }) {
    const outros = cardsDaRaiaEmOrdem(personId, 'afazer').filter(c => c.id !== ignorarId);
    if (!outros.length) return false; // é a única da raia: não há o que escolher

    const card = { title: titulo || '(sem título)' };
    const pessoa = (state.people || []).find(p => p.id === personId);
    const total = outros.length + 1;
    let escolhida = Math.min(total, Math.max(1, inicial || total));

    const modal = document.createElement('div');
    modal.className = 'modal pos-nova-modal';
    modal.style.display = 'flex';
    document.body.appendChild(modal);

    const desenhar = () => {
        const linhas = [];
        for (let i = 1; i <= total; i++) {
            if (i === escolhida) {
                linhas.push(`<li class="pos-nova-item is-nova"><span class="pos-nova-num">${i}º</span> ${escapeHtml(card.title)} <em>(nova)</em></li>`);
            } else {
                linhas.push(`<li><button type="button" class="pos-nova-slot" data-pos="${i}">Colocar aqui (${i}º)</button></li>`);
            }
            const existente = outros[i - 1];
            if (existente) {
                const numero = i < escolhida ? i : i + 1;
                linhas.push(`<li class="pos-nova-item is-clicavel" data-ver-card="${escapeHtml(existente.id)}" title="Clique para ver o card"><span class="pos-nova-num">${numero}º</span> ${escapeHtml(existente.title)} <i class="fa-regular fa-eye pos-nova-ver"></i></li>`);
            }
        }
        modal.innerHTML = `
            <div class="modal-content pos-nova-conteudo">
                <h3>Posição da nova tarefa</h3>
                <p class="pos-nova-sub">A Fazer de <b>${escapeHtml(pessoa ? pessoa.name : '')}</b> · clique em "Colocar aqui" para escolher</p>
                <ol class="pos-nova-lista">${linhas.join('')}</ol>
                <div class="confirm-actions">
                    <button type="button" class="btn-secondary" data-pos-cancelar>Deixar no fim</button>
                    <button type="button" class="btn-primary" data-pos-salvar>Salvar posição</button>
                </div>
            </div>`;
        modal.querySelectorAll('.pos-nova-slot').forEach(b => b.addEventListener('click', () => {
            escolhida = parseInt(b.dataset.pos, 10);
            desenhar();
        }));
        modal.querySelectorAll('[data-ver-card]').forEach(li => li.addEventListener('click', () => abrirResumoDoCard(li.dataset.verCard)));
        modal.querySelector('[data-pos-cancelar]').addEventListener('click', fechar);
        modal.querySelector('[data-pos-salvar]').addEventListener('click', () => {
            fechar();
            aoSalvar(escolhida, total);
        });
    };
    const fechar = () => modal.remove();
    desenhar();
    return true;
}

// Janela só de leitura com o conteúdo de um card. Serve pra consultar uma
// tarefa sem sair de onde se está (lista de posição, Relatório de Backlog —
// que não tem o post-it aberto do quadro). Fica por cima de qualquer modal.
function abrirResumoDoCard(cardId) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card) return;
    const dataBR = iso => iso ? iso.split('-').reverse().join('/') : '—';
    const pessoa = (state.people || []).find(p => p.id === card.personId);
    const raia = (RAIAS_PARA_MOVER.find(r => r.key === (card.status || 'todo')) || {}).label || '';
    const pct = getProgress(card).percent;
    const inicio = card.startDate || (card.createdAt ? new Date(card.createdAt).toISOString().slice(0, 10) : '');
    const checklist = card.checklist || [];
    const anexos = card.attachments || [];
    const comentarios = card.comments || [];
    const chips = (lista, nome) => lista.map(x => `<span class="depto-tag">${escapeHtml(nome ? nome(x) : x)}</span>`).join('');

    const modal = document.createElement('div');
    modal.className = 'modal card-resumo-modal';
    modal.style.display = 'flex';
    modal.innerHTML = `
        <div class="modal-content card-resumo">
            <button type="button" class="card-resumo-fechar" title="Fechar">&times;</button>
            <h3>${escapeHtml(card.title || '(sem título)')}</h3>
            <p class="card-resumo-meta">
                ${escapeHtml(pessoa ? pessoa.name : 'Sem coluna')}${raia ? ` · ${escapeHtml(raia)}` : ''}
                · Início ${dataBR(inicio)} · Prazo ${dataBR(card.dueDate)} · ${pct}%
            </p>
            ${(card.departamentos || []).length || (card.assignees || []).length ? `
                <div class="card-resumo-chips">${chips(card.departamentos || [])}${chips(card.assignees || [], nomeDaTagDePessoa)}</div>` : ''}
            <h4>Resumo</h4>
            <p class="card-resumo-texto">${(card.resumo || '').trim() ? escapeHtml(card.resumo) : '<em>Sem resumo.</em>'}</p>
            ${checklist.length ? `
                <h4>Checklist</h4>
                <ul class="card-resumo-check">${checklist.map(i => `<li class="${i.checked ? 'is-ok' : ''}"><i class="fa-${i.checked ? 'solid fa-square-check' : 'regular fa-square'}"></i> ${escapeHtml(i.text)}</li>`).join('')}</ul>` : ''}
            ${anexos.length ? `
                <h4>Anexos</h4>
                <ul class="card-resumo-anexos">${anexos.map(a => `<li><a href="${escapeHtml(/^\s*javascript:/i.test(a.url || a.data || '') ? '#' : (a.url || a.data || '#'))}" target="_blank" rel="noopener"><i class="fa-solid fa-paperclip"></i> ${escapeHtml(a.name || 'anexo')}</a></li>`).join('')}</ul>` : ''}
            ${comentarios.length ? `
                <h4>Comentários</h4>
                <ul class="card-resumo-coment">${comentarios.map(c => `<li><b>${escapeHtml(nomeDaTagDePessoa(c.author || ''))}</b> ${escapeHtml(c.text || '')}</li>`).join('')}</ul>` : ''}
        </div>`;
    document.body.appendChild(modal);
    const fechar = () => { modal.remove(); document.removeEventListener('keydown', aoTeclar, true); };
    const aoTeclar = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fechar(); } };
    modal.querySelector('.card-resumo-fechar').addEventListener('click', fechar);
    modal.addEventListener('click', (e) => { if (e.target === modal) fechar(); });
    document.addEventListener('keydown', aoTeclar, true);
}

// Depois de salvar uma tarefa nova sem ter escolhido a posição no formulário
function abrirEscolhaDePosicao(cardId) {
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card || isObserver) return;
    abrirListaDePosicao({
        titulo: card.title,
        personId: card.personId,
        ignorarId: card.id,
        aoSalvar: (escolhida, total) => {
            if (escolhida === total) return;
            colocarNaPosicao(card, escolhida);
            renderBoard();
            showToast(`"${escapeHtml(card.title)}" ficou na ${escolhida}ª posição`, 'success');
        }
    });
}

function buildPostItElement(card) {
    const el = document.createElement('div');
    el.className = `postit ${card.color}`;
    el.id = card.id;
    if (!isObserver) {
        el.setAttribute('draggable', 'true');
        el.addEventListener('dragstart', dragStart);
        el.addEventListener('dragend', dragEnd);
    }
    el.addEventListener('mouseenter', () => { hoveredCardId = card.id; });
    el.addEventListener('mouseleave', () => { if (hoveredCardId === card.id) hoveredCardId = null; });

    const progress = getProgress(card);
    const priorityLabel = { baixa: 'Baixa', media: 'Média', alta: 'Alta' }[card.priority] || '';
    const percentLabel = progress.total > 0 ? `${progress.percent}%` : '—';

    const cardLabels = (card.labelIds || []).map(id => state.labels.find(l => l.id === id)).filter(Boolean);
    const labelsHtml = cardLabels.length > 0
        ? `<div class="postit-labels">${cardLabels.map(l => `<span class="label-chip" style="background:${escapeHtml(l.color)}">${escapeHtml(l.name)}</span>`).join('')}</div>`
        : '';

    const sticker = getStickerById(card.stickerId);
    const stickerHtml = sticker ? `<span class="postit-sticker-stamp" title="${escapeHtml(sticker.label)}"><i class="fa-solid ${sticker.icon}"></i></span>` : '';
    const coverHtml = card.coverImage ? `<img src="${card.coverImage}" class="postit-cover" alt="Capa">` : '';

    let datesHtml = '';
    if (card.startDate || card.dueDate) {
        const startLabel = card.startDate ? formatDateBR(card.startDate) : '—';
        const dueLabel = card.dueDate ? formatDateBR(card.dueDate) : '—';
        let dueColor = '';
        if (card.dueDate) {
            if (isOverdue(card)) dueColor = 'color:var(--red); font-weight:700;';
            else if (isDueSoon(card)) dueColor = 'color:var(--gold); font-weight:700;';
            else dueColor = 'color:var(--green); font-weight:700;';
        }
        datesHtml = `<div class="postit-dates"><i class="fa-solid fa-circle-dot" style="color:#22c55e;"></i> ${startLabel} &nbsp;→&nbsp; <span style="${dueColor}"><i class="fa-solid fa-calendar-days"></i> ${dueLabel}</span></div>`;
    }

    el.innerHTML = `
        ${coverHtml}
        ${stickerHtml}
        <div class="postit-compact-top">
            <div class="postit-title-wrap">
                <span class="postit-posicao" title="Posição na raia (prioridade)">${posicaoNaRaia(card)}</span>
                <h4 class="inline-editable" onclick="event.stopPropagation();" ${isObserver ? '' : `ondblclick="startInlineEditCardTitle(event, '${card.id}')"`}>${escapeHtml(card.title)}</h4>
            </div>
            <div style="display:flex; align-items:center; gap:0.35rem; flex-shrink:0;">
                ${isObserver ? '' : `<button class="postit-reuniao-btn ${card.reuniao ? 'is-on' : ''}" data-reuniao-card="${card.id}" title="${card.reuniao ? 'Tirar das Reuniões' : 'Enviar para Reuniões'}" onclick="event.stopPropagation(); alternarReuniao('${card.id}')"><i class="fa-solid fa-users"></i></button>`}
                <button class="postit-star-btn ${card.starred ? 'is-starred' : ''}" title="Favoritar" onclick="event.stopPropagation(); handleToggleStar('${card.id}')"><i class="fa-solid fa-star"></i></button>
                <button class="delete-card-btn" onclick="event.stopPropagation(); handleDeleteCard('${card.id}')">&times;</button>
            </div>
        </div>
        ${labelsHtml}
        ${datesHtml}
        ${deptosDoCardHtml(card)}
        ${card.emailDraft && card.emailDraft.to ? `<div class="postit-email-para" title="E-mail previsto para: ${escapeHtml(card.emailDraft.to)}"><i class="fa-solid fa-envelope"></i> ${escapeHtml(card.emailDraft.to)}</div>` : ''}
        <div class="postit-compact-meta">
            <span class="tag tag-priority-${card.priority}">${priorityLabel}</span>
            <span class="postit-compact-percent">${percentLabel}</span>
        </div>
    `;

    el.addEventListener('click', () => openViewModal(card.id));

    return el;
}

function handleToggleStar(cardId) {
    toggleStar(cardId);
    renderBoard();
}

function startInlineEditCardTitle(event, cardId) {
    event.stopPropagation();
    const el = event.currentTarget;
    el.contentEditable = 'true';
    el.classList.add('editing');
    el.focus();
    document.execCommand('selectAll', false, null);

    const finish = (commit) => {
        el.contentEditable = 'false';
        el.classList.remove('editing');
        el.removeEventListener('blur', onBlur);
        el.removeEventListener('keydown', onKeydown);
        if (commit) {
            const newTitle = el.textContent.trim();
            if (newTitle) {
                const card = state.cards.find(c => c.id === cardId);
                if (card) { card.title = newTitle; persistCard(card); }
            }
        }
        renderBoard();
    };
    const onBlur = () => finish(true);
    const onKeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKeydown);
}

function startInlineEditColumnName(event, personId) {
    event.stopPropagation();
    const el = event.currentTarget;
    el.contentEditable = 'true';
    el.classList.add('editing');
    el.focus();
    document.execCommand('selectAll', false, null);

    const finish = (commit) => {
        el.contentEditable = 'false';
        el.classList.remove('editing');
        el.removeEventListener('blur', onBlur);
        el.removeEventListener('keydown', onKeydown);
        if (commit) {
            const newName = el.textContent.trim();
            if (newName) {
                const person = state.people.find(p => p.id === personId);
                if (person) { person.name = newName; persistPerson(person); }
            }
        }
        renderBoard();
    };
    const onBlur = () => finish(true);
    const onKeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKeydown);
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}

// Limpa espaçamento irregular de texto colado (tabs, espaços múltiplos,
// linhas em branco extras) — comum quando se cola de Word/Notion/sites —
// mas preserva as quebras de linha reais, que é o que a formatação
// (numeração, listas) precisa pra continuar legível.
// Descobre em que posição (contando caracteres de texto puro) o cursor está
// dentro de um elemento editável — usado pra saber a linha atual ao apertar Enter.
function getCaretOffsetWithin(el) {
    const selection = window.getSelection();
    if (!selection.rangeCount) return el.textContent.length;
    const range = selection.getRangeAt(0);
    const preRange = range.cloneRange();
    preRange.selectNodeContents(el);
    preRange.setEnd(range.endContainer, range.endOffset);
    return preRange.toString().length;
}

// Insere texto na posição do cursor dentro de um elemento editável, sem
// depender do execCommand (API antiga, com comportamento inconsistente
// entre navegadores).
function insertTextAtCursor(el, text) {
    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.setEndAfter(textNode);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
}

// Converte o HTML colado (que costuma ter cada linha visual como um
// bloco/div separado) em texto com quebras de linha reais — usando o
// innerText do próprio navegador, que já sabe "ler" como cada bloco
// apareceria visualmente, em vez do textContent (que ignora blocos e
// junta tudo sem separador nenhum).
function htmlToTextWithLineBreaks(html) {
    const container = document.createElement('div');
    container.style.position = 'absolute';
    container.style.left = '-9999px';
    container.innerHTML = html;
    document.body.appendChild(container);
    const text = container.innerText;
    document.body.removeChild(container);
    return text;
}

// Limpa HTML colado/editado: remove qualquer coisa perigosa (scripts,
// atributos tipo onclick, links "javascript:") mas mantém a formatação e
// os links de verdade — negrito, itálico, quebras de linha, <a> clicável.
function sanitizeRichText(html) {
    const container = document.createElement('div');
    container.innerHTML = html;

    container.querySelectorAll('script, style, iframe, object, embed, form, input, button, link, meta').forEach(el => el.remove());

    // "Desembrulha" tabelas e listas (table/tr/td/th/ol/ul/li) — essas
    // estruturas costumam trazer bordas/estilos padrão do navegador que
    // sobram como resquício visual estranho (tipo uma caixa em volta de um
    // número). Mantém só o conteúdo de dentro, com uma quebra de linha no
    // lugar de cada célula/item, sem a "moldura" da tabela/lista em si.
    container.querySelectorAll('table, thead, tbody, tr, td, th, ol, ul, li').forEach(el => {
        const frag = document.createDocumentFragment();
        while (el.firstChild) frag.appendChild(el.firstChild);
        frag.appendChild(document.createTextNode('\n'));
        el.replaceWith(frag);
    });

    container.querySelectorAll('*').forEach(el => {
        [...el.attributes].forEach(attr => {
            const name = attr.name.toLowerCase();
            const isEventHandler = name.startsWith('on');
            const isDangerousHref = name === 'href' && /^\s*javascript:/i.test(attr.value);
            const isAllowed = ['href', 'target', 'rel'].includes(name) && el.tagName === 'A';
            if (isEventHandler || isDangerousHref || !isAllowed) {
                el.removeAttribute(attr.name);
            }
        });
        if (el.tagName === 'A') {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
        }
    });

    // Adiciona o ícone (favicon) do site antes do texto de cada link,
    // desde que ainda não tenha um (evita duplicar em edições repetidas).
    container.querySelectorAll('a[href]').forEach(a => {
        if (a.querySelector('.link-favicon')) return;
        try {
            const hostname = new URL(a.getAttribute('href')).hostname;
            const favicon = document.createElement('img');
            favicon.src = getFaviconUrl(hostname);
            favicon.alt = '';
            favicon.className = 'link-favicon';
            a.insertBefore(favicon, a.firstChild);
        } catch (e) { /* href inválido, sem favicon */ }
    });

    return container.innerHTML;
}

// Insere HTML (já limpo/sanitizado) na posição do cursor.
function insertHtmlAtCursor(el, html) {
    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const fragment = range.createContextualFragment(html);
    const lastNode = fragment.lastChild;
    range.insertNode(fragment);
    if (lastNode) {
        range.setStartAfter(lastNode);
        range.setEndAfter(lastNode);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
    }
}

function normalizeMultilineText(rawText) {
    return rawText
        .split('\n')
        .map(line => line.replace(/[ \t]+/g, ' ').trim())
        .filter(line => line !== '')
        .join('\n');
}

// Atualiza a régua numerada (1, 2, 3...) ao lado da textarea de checklist,
// uma linha pra cada linha de texto digitada.
function updateChecklistLineNumbers() {
    const textarea = document.getElementById('cardDesc');
    const gutter = document.getElementById('cardDescLineNumbers');
    if (!textarea || !gutter) return;
    const lineCount = Math.max(1, textarea.value.split('\n').length);
    gutter.innerHTML = Array.from({ length: lineCount }, (_, i) => i + 1).join('\n');
}

// ==========================================
// PAINÉIS FLUTUANTES: RESUMO (esquerda) E E-MAIL (direita)
// ==========================================
// Aparecem ao lado do post-it aberto e podem ser arrastados pela barra de
// cima. Se a pessoa arrastar, a posição fica lembrada neste navegador; sem
// isso, ficam colados nas laterais do post-it a cada abertura.
// O e-mail NÃO é enviado: o painel só registra PARA QUEM a tarefa será
// enviada e o texto da mensagem. Fica gravado na própria tarefa (emailDraft),
// então qualquer pessoa que abrir a tarefa vê o destinatário e o texto.

const PAINEIS_POS_KEY = 'mse_paineis_flutuantes';
let emailCardId = null;
let emailSalvarTimer = null;

function lerPosicoesDosPaineis() {
    try { return JSON.parse(localStorage.getItem(PAINEIS_POS_KEY) || '{}') || {}; } catch (e) { return {}; }
}

function salvarPosicaoDoPainel(nome, x, y) {
    const pos = lerPosicoesDosPaineis();
    pos[nome] = { x, y };
    try { localStorage.setItem(PAINEIS_POS_KEY, JSON.stringify(pos)); } catch (e) { /* segue sem lembrar */ }
}

function manterPainelNaTela(painel, x, y) {
    const maxX = Math.max(0, window.innerWidth - painel.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - 40); // deixa sempre a barra visível
    return { x: Math.min(Math.max(0, x), maxX), y: Math.min(Math.max(0, y), maxY) };
}

function aplicarPosicaoDoPainel(painel, x, y) {
    const p = manterPainelNaTela(painel, x, y);
    painel.style.left = `${p.x}px`;
    painel.style.top = `${p.y}px`;
}

// Cola cada painel numa lateral do post-it (a menos que a pessoa já tenha
// arrastado: aí vale a posição lembrada).
function posicionarPaineisFlutuantes() {
    const conteudo = document.querySelector('#viewCardModal .view-modal-content');
    if (!conteudo) return;
    const r = conteudo.getBoundingClientRect();
    const salvas = lerPosicoesDosPaineis();
    const gap = 14;

    document.querySelectorAll('#viewCardModal .float-panel').forEach(painel => {
        if (painel.style.display === 'none') return;
        const nome = painel.dataset.panel;
        if (salvas[nome]) {
            aplicarPosicaoDoPainel(painel, salvas[nome].x, salvas[nome].y);
        } else {
            aplicarPosicaoDoPainel(painel, r.right + gap, r.top + 20);
        }
    });
}

function tornarPainelArrastavel(painel) {
    const alca = painel.querySelector('.float-panel-handle');
    if (!alca || alca.dataset.arrastavel) return;
    alca.dataset.arrastavel = '1';

    alca.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return; // botões da barra (minimizar) não arrastam
        e.preventDefault();
        const inicio = painel.getBoundingClientRect();
        const dx = e.clientX - inicio.left;
        const dy = e.clientY - inicio.top;
        painel.classList.add('is-dragging');
        alca.setPointerCapture(e.pointerId);

        const mover = (ev) => aplicarPosicaoDoPainel(painel, ev.clientX - dx, ev.clientY - dy);
        const soltar = (ev) => {
            alca.removeEventListener('pointermove', mover);
            alca.removeEventListener('pointerup', soltar);
            alca.removeEventListener('pointercancel', soltar);
            painel.classList.remove('is-dragging');
            const f = painel.getBoundingClientRect();
            salvarPosicaoDoPainel(painel.dataset.panel, Math.round(f.left), Math.round(f.top));
        };
        alca.addEventListener('pointermove', mover);
        alca.addEventListener('pointerup', soltar);
        alca.addEventListener('pointercancel', soltar);
    });
}

// Texto padrão do e-mail, montado a partir da tarefa.
function montarTextoDoEmail(card) {
    const pessoa = (state.people || []).find(p => p.id === card.personId);
    const raia = (RAIAS_PARA_MOVER.find(l => l.key === (card.status || 'todo')) || {}).label || '';
    const prioridade = { baixa: 'Baixa', media: 'Média', alta: 'Alta' }[card.priority] || '';
    const fmt = (d) => d ? d.split('-').reverse().join('/') : '';

    const linhas = [];
    linhas.push(`Tarefa: ${card.title}`);
    if (pessoa) linhas.push(`Responsável (coluna): ${pessoa.name}${pessoa.isDone ? '' : (raia ? ' · ' + raia : '')}`);
    if (prioridade) linhas.push(`Prioridade: ${prioridade}`);
    if (card.startDate) linhas.push(`Início: ${fmt(card.startDate)}`);
    if (card.dueDate) linhas.push(`Prazo: ${fmt(card.dueDate)}`);
    const progresso = getProgress(card);
    if (progresso.total > 0) linhas.push(`Progresso: ${progresso.percent}% (${progresso.done}/${progresso.total})`);

    if ((card.resumo || '').trim()) {
        linhas.push('', 'Resumo:', card.resumo.trim());
    }

    if ((card.checklist || []).length > 0) {
        linhas.push('', 'Checklist:');
        card.checklist.forEach(item => {
            linhas.push(`${item.checked ? '[x]' : '[ ]'} ${item.text}`);
            (item.subItems || []).forEach(sub => linhas.push(`      ${sub.checked ? '[x]' : '[ ]'} ${sub.text}`));
        });
    }

    return { subject: card.title, text: linhas.join('\n') };
}

// Destinatários prováveis: quem está no quadro (e-mails dos membros).
function sugestoesDeDestinatarios(card) {
    const emails = new Set();
    (state.knownUsers || []).forEach(u => { if (String(u).includes('@')) emails.add(u); });
    Object.keys(state.members || {}).forEach(u => { if (String(u).includes('@')) emails.add(u); });
    (card.assignees || []).forEach(u => { if (String(u).includes('@')) emails.add(u); });
    emails.delete(currentUserName);
    return [...emails];
}

// Os painéis de resumo e e-mail começam FECHADOS toda vez que um post-it é
// aberto; um botãozinho ao lado do post-it abre cada um, e o X do painel fecha.
const paineisAbertos = { email: false };
const PAINEL_IDS = { email: 'viewEmailPanel' };
// Mostra cada painel só se estiver aberto, e o botãozinho só se estiver fechado.
// data-disponivel = 0 quando o painel não faz sentido (ex.: resumo vazio para
// quem só observa).
function atualizarPaineis() {
    Object.keys(PAINEL_IDS).forEach(nome => {
        const painel = document.getElementById(PAINEL_IDS[nome]);
        if (!painel) return;
        const disponivel = painel.dataset.disponivel !== '0';
        const aberto = disponivel && paineisAbertos[nome];
        painel.style.display = aberto ? (nome === 'email' ? 'flex' : 'block') : 'none';
        // Os botões moram na linha do "Automático (pelo checklist)", dentro do
        // post-it — que é redesenhada várias vezes (ver observador em setupPaineisFlutuantes).
        document.querySelectorAll(`#viewCardModal [data-abrir-painel="${nome}"]`).forEach(botao => {
            botao.style.display = disponivel && !aberto ? 'flex' : 'none';
        });
    });
    posicionarPaineisFlutuantes();
}

function abrirPainel(nome) {
    paineisAbertos[nome] = true;
    atualizarPaineis();
    const campo = nome === 'email' ? document.getElementById('emailTo') : null;
    if (campo && !campo.readOnly) campo.focus();
}

function fecharPainel(nome) {
    if (nome === 'email') gravarRascunhoDoEmail(true); // grava o que estava pendente
    paineisAbertos[nome] = false;
    atualizarPaineis();
}

function prepararPainelEmail(card) {
    const painel = document.getElementById('viewEmailPanel');
    if (!painel) return;
    painel.dataset.disponivel = '1';

    // Fecha pendência de gravação do post-it anterior antes de trocar
    gravarRascunhoDoEmail(true);

    emailCardId = card.id;
    const salvo = card.emailDraft;
    const padrao = montarTextoDoEmail(card);
    // O e-mail começa VAZIO: só traz o texto da tarefa se a pessoa pedir
    // (botão "Preencher com os dados da tarefa").
    document.getElementById('emailTo').value = salvo ? (salvo.to || '') : '';
    document.getElementById('emailSubject').value = salvo && salvo.subject != null ? salvo.subject : '';
    document.getElementById('emailText').value = salvo && salvo.text != null ? salvo.text : '';

    document.getElementById('emailToList').innerHTML = sugestoesDeDestinatarios(card)
        .map(e => `<option value="${escapeHtml(e)}"></option>`).join('');

    // Quem só observa lê, mas não altera
    ['emailTo', 'emailSubject', 'emailText'].forEach(id => { document.getElementById(id).readOnly = isObserver; });
}

// Grava o rascunho na tarefa (e no servidor). Só grava se mudou alguma coisa.
function gravarRascunhoDoEmail(imediato) {
    clearTimeout(emailSalvarTimer);
    if (!emailCardId || isObserver) return;
    const card = (state.cards || []).find(c => c.id === emailCardId);
    const para = document.getElementById('emailTo');
    if (!card || !para) return;

    const novo = {
        to: para.value.trim(),
        subject: document.getElementById('emailSubject').value,
        text: document.getElementById('emailText').value
    };
    const atual = card.emailDraft || null;
    // Rascunho em branco (sem destinatário, assunto nem texto) não precisa ficar guardado
    const semNada = !novo.to && !novo.subject.trim() && !novo.text.trim();
    if (semNada && !atual) return;
    if (atual && atual.to === novo.to && atual.subject === novo.subject && atual.text === novo.text) return;

    card.emailDraft = semNada ? null : novo;
    persistCard(card);
    if (typeof renderBoard === 'function') renderBoard();
}

function agendarGravacaoDoEmail() {
    clearTimeout(emailSalvarTimer);
    emailSalvarTimer = setTimeout(() => gravarRascunhoDoEmail(false), 900);
}

function setupPaineisFlutuantes() {
    document.querySelectorAll('#viewCardModal .float-panel').forEach(tornarPainelArrastavel);

    const painel = document.getElementById('viewEmailPanel');
    if (!painel) return;

    document.getElementById('emailMinBtn').addEventListener('click', () => fecharPainel('email'));
    // Os botões que abrem os painéis são recriados toda vez que a linha de
    // progresso é redesenhada: por isso o clique é tratado no modal inteiro
    // e um observador reaplica quem aparece/some.
    document.getElementById('viewCardModal').addEventListener('click', (e) => {
        const botao = e.target.closest('[data-abrir-painel]');
        if (botao) abrirPainel(botao.dataset.abrirPainel);
    });
    const progressoEl = document.getElementById('viewCardProgress');
    if (progressoEl) new MutationObserver(() => atualizarPaineis()).observe(progressoEl, { childList: true });
    ['emailTo', 'emailSubject', 'emailText'].forEach(id => {
        document.getElementById(id).addEventListener('input', agendarGravacaoDoEmail);
    });
    // Fechar o post-it também grava o que estava pendente
    document.getElementById('viewCardModal').addEventListener('click', (e) => {
        if (e.target.id === 'closeViewModalBtn' || e.target.id === 'viewCardModal') gravarRascunhoDoEmail(true);
    });

    // Se a janela mudar de tamanho, traz de volta pra tela quem ficou de fora
    window.addEventListener('resize', () => {
        if (document.getElementById('viewCardModal').style.display === 'flex') posicionarPaineisFlutuantes();
    });
}

// Desenha o resumo, logo abaixo da barra de progressão do post-it aberto.
function renderViewCardResumo(card) {
    const section = document.getElementById('viewCardResumoSection');
    const el = document.getElementById('viewCardResumo');
    if (!section || !el) return;

    const texto = (card.resumo || '').trim();

    if (texto) {
        // linkifyText já escapa o texto e transforma links em <a> clicáveis
        el.innerHTML = linkifyText(texto);
        el.classList.remove('view-resumo-vazio');
        section.style.display = 'block';
    } else if (!isObserver) {
        // Sem resumo, mas quem está vendo pode escrever: mostra o convite,
        // senão não haveria onde dar o duplo clique pra criar o primeiro.
        el.textContent = 'Sem resumo — dois cliques para escrever';
        el.classList.add('view-resumo-vazio');
        section.style.display = 'block';
    } else {
        el.textContent = '';
        el.classList.remove('view-resumo-vazio');
        section.style.display = 'none';
    }

    // Recria o listener a cada render porque o texto (e o card) mudam
    el.ondblclick = isObserver ? null : (e) => startInlineEditCardResumo(e, card.id);
    el.title = isObserver ? '' : 'Dois cliques para editar';
}

// Edição do resumo direto no post-it aberto (duplo clique). Diferente do
// título, aqui Enter quebra linha em vez de salvar — resumo é texto de
// várias linhas. Salva ao clicar fora; Esc cancela.
function startInlineEditCardResumo(event, cardId) {
    event.stopPropagation();
    const el = event.currentTarget;
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    // Começa do texto puro (sem os links já transformados em <a>) e sem o
    // texto de convite, que não é conteúdo de verdade.
    el.classList.remove('view-resumo-vazio');
    el.textContent = card.resumo || '';

    el.contentEditable = 'true';
    el.classList.add('editing');
    el.focus();
    document.execCommand('selectAll', false, null);

    const finish = async (commit) => {
        el.contentEditable = 'false';
        el.classList.remove('editing');
        el.removeEventListener('blur', onBlur);
        el.removeEventListener('keydown', onKeydown);
        el.removeEventListener('paste', onPaste);

        if (commit) {
            // O contentEditable troca espaços por &nbsp;; volta pra espaço normal
            const novo = el.innerText.replace(/\u00a0/g, ' ').trim();
            if (novo !== (card.resumo || '')) {
                card.resumo = novo;
                // Espera o servidor confirmar antes de seguir — a sincronização
                // automática roda a cada 6s e sobrescreveria a edição com a
                // versão antiga se ela ainda não tivesse sido gravada.
                await persistCard(card);
                logAudit(`Editou o resumo da tarefa "${card.title}"`);
            }
        }

        renderViewCardResumo(card);
    };

    const onBlur = () => finish(true);
    const onKeydown = (e) => {
        // Enter quebra linha (comportamento padrão). Esc cancela.
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    // Cola sempre como texto puro — resumo não guarda formatação
    const onPaste = (e) => {
        e.preventDefault();
        const texto = (e.clipboardData || window.clipboardData).getData('text/plain');
        document.execCommand('insertText', false, texto);
    };

    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKeydown);
    el.addEventListener('paste', onPaste);
}

// Desenha a lista de atividades (e sub-itens) dentro do modal do post-it.
// Fica separada de openViewModal porque marcar um sub-item precisa redesenhar
// só esta parte — abrir o modal inteiro de novo perderia a rolagem da tela.
function renderViewCardChecklist(card) {
    const checklistContainer = document.getElementById('viewCardChecklist');
    if (!checklistContainer) return;

    checklistContainer.innerHTML = '';
    (card.checklist || []).forEach((item, index) => {
        checklistContainer.appendChild(buildChecklistItemRow(card, item, index, null));
        (item.subItems || []).forEach((subItem, subIndex) => {
            checklistContainer.appendChild(buildChecklistItemRow(card, subItem, index, subIndex));
        });
        if (!isObserver) {
            const addSubBtn = document.createElement('button');
            addSubBtn.type = 'button';
            addSubBtn.className = 'checklist-add-sub-btn';
            addSubBtn.innerHTML = '<i class="fa-solid fa-plus"></i> Adicionar sub-item';
            addSubBtn.addEventListener('click', () => addSubChecklistItem(card.id, index));
            checklistContainer.appendChild(addSubBtn);
        }
    });
}

function buildChecklistItemRow(card, item, itemIndex, subIndex) {
    const row = document.createElement('div');
    row.className = subIndex === null ? 'checklist-item' : 'checklist-item checklist-subitem';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!item.checked;
    if (isObserver) checkbox.disabled = true;
    checkbox.addEventListener('change', () => {
        persistChecklistToggle(card.id, itemIndex, subIndex);
        toggleChecklistItemLocally(card, itemIndex, subIndex);
        const atual = state.cards.find(c => c.id === card.id) || card;
        document.getElementById('viewCardProgress').innerHTML = buildProgressBarHtml(getProgress(atual), card);
        // Redesenha as linhas: marcar um sub-item muda a barrinha da atividade
        // a que ele pertence.
        renderViewCardChecklist(atual);
        renderBoard();
    });
    row.appendChild(checkbox);

    const span = document.createElement('span');
    span.className = 'inline-editable';
    span.innerHTML = item.isRichText ? item.text : linkifyText(item.text);
    span.title = isObserver ? '' : 'Dois cliques para editar';
    if (!isObserver) {
        span.addEventListener('dblclick', (e) => startInlineEditChecklistText(e, card.id, itemIndex, subIndex));
    }
    row.appendChild(span);

    // Barrinha de progresso da atividade — só nos itens de primeiro nível que
    // têm sub-itens. É o andamento DAQUELA atividade; não entra na barra geral
    // do post-it (ver getProgress).
    if (subIndex === null) {
        const itemProgress = getChecklistItemProgress(item);
        if (itemProgress) {
            const prog = document.createElement('span');
            prog.className = 'checklist-item-progress';
            prog.title = `${itemProgress.done} de ${itemProgress.total} sub-itens concluídos`;
            prog.innerHTML = `
                <span class="checklist-item-progress-track"><span class="checklist-item-progress-fill" style="width:${itemProgress.percent}%"></span></span>
                <span class="checklist-item-progress-label">${itemProgress.percent}% (${itemProgress.done}/${itemProgress.total})</span>
            `;
            row.appendChild(prog);
        }
    }

    if (!isObserver) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'checklist-item-delete-btn';
        delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
        delBtn.title = 'Excluir item';
        delBtn.addEventListener('click', () => deleteChecklistItem(card.id, itemIndex, subIndex));
        row.appendChild(delBtn);
    }

    return row;
}

// Atualiza o checked localmente (pra refletir na hora, sem esperar o servidor)
function toggleChecklistItemLocally(card, itemIndex, subIndex) {
    if (subIndex === null) {
        card.checklist[itemIndex].checked = !card.checklist[itemIndex].checked;
    } else {
        card.checklist[itemIndex].subItems[subIndex].checked = !card.checklist[itemIndex].subItems[subIndex].checked;
    }
}

function startInlineEditChecklistText(event, cardId, itemIndex, subIndex) {
    event.stopPropagation();
    const el = event.currentTarget;
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    const item = subIndex === null ? card.checklist[itemIndex] : card.checklist[itemIndex].subItems[subIndex];

    el.contentEditable = 'true';
    el.classList.add('editing');
    // Se o item já tem formatação rica, edita em cima do HTML de verdade
    // (mantendo links/negrito visíveis); senão, começa como texto simples.
    if (item.isRichText) {
        el.innerHTML = item.text;
    } else {
        el.textContent = item.text;
    }
    el.focus();
    document.execCommand('selectAll', false, null);

    const finish = (commit) => {
        el.contentEditable = 'false';
        el.classList.remove('editing');
        el.removeEventListener('blur', onBlur);
        el.removeEventListener('keydown', onKeydown);
        el.removeEventListener('paste', onPaste);
        if (commit) {
            // Guarda como HTML rico (limpo/sanitizado) — preserva formatação,
            // links clicáveis e quebras de linha exatamente como ficou editado.
            const newHtml = sanitizeRichText(el.innerHTML).trim();
            const hasContent = el.textContent.trim() !== '';
            if (newHtml && hasContent) {
                const updated = { text: newHtml, isRichText: true };
                if (subIndex === null) {
                    card.checklist[itemIndex].text = updated.text;
                    card.checklist[itemIndex].isRichText = true;
                } else {
                    card.checklist[itemIndex].subItems[subIndex].text = updated.text;
                    card.checklist[itemIndex].subItems[subIndex].isRichText = true;
                }
                persistCard(card);
            }
        }
        openViewModal(card.id);
        renderBoard();
    };
    const onBlur = () => finish(true);
    const onKeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();

            // Olha a linha atual (do início dela até o cursor) pra saber se
            // tem numeração — se tiver, continua contando na linha nova.
            const fullText = el.textContent;
            const cursorOffset = getCaretOffsetWithin(el);
            const textBeforeCursor = fullText.slice(0, cursorOffset);
            const currentLineStart = textBeforeCursor.lastIndexOf('\n') + 1;
            const currentLine = textBeforeCursor.slice(currentLineStart);

            const match = currentLine.match(/^(\s*)(\d+)([.\-)])\s?/);
            let insertText = '\n';
            if (match) {
                const [, indent, num, sep] = match;
                const nextNum = parseInt(num, 10) + 1;
                insertText = `\n${indent}${nextNum}${sep} `;
            }

            insertTextAtCursor(el, insertText);
            return;
        }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    // Ao colar, mantém a formatação e os links de verdade — só passa pelo
    // sanitizador (tira scripts e qualquer coisa perigosa), sem reduzir tudo
    // a texto puro como fazíamos antes.
    const onPaste = (e) => {
        e.preventDefault();
        const clipboard = e.clipboardData || window.clipboardData;
        const htmlData = clipboard.getData('text/html');
        const plainData = clipboard.getData('text/plain');
        if (htmlData) {
            insertHtmlAtCursor(el, sanitizeRichText(htmlData));
        } else {
            insertTextAtCursor(el, plainData);
        }
    };
    el.addEventListener('blur', onBlur);
    el.addEventListener('keydown', onKeydown);
    el.addEventListener('paste', onPaste);
}

function addSubChecklistItem(cardId, itemIndex) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;
    if (!card.checklist[itemIndex].subItems) card.checklist[itemIndex].subItems = [];
    card.checklist[itemIndex].subItems.push({ text: 'Novo item', checked: false });
    persistCard(card);
    openViewModal(card.id);
    renderBoard();
}

function deleteChecklistItem(cardId, itemIndex, subIndex) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    const item = subIndex === null ? card.checklist[itemIndex] : card.checklist[itemIndex].subItems[subIndex];
    const itemLabel = (item.text || '').replace(/<[^>]*>/g, '').trim().slice(0, 60) || 'este item';

    showConfirm(`Excluir "${itemLabel}"?`, () => {
        let removed;
        if (subIndex === null) {
            removed = card.checklist.splice(itemIndex, 1)[0];
        } else {
            removed = card.checklist[itemIndex].subItems.splice(subIndex, 1)[0];
        }
        persistCard(card);
        openViewModal(card.id);
        renderBoard();

        // Desfazer rápido — volta o item excluído se clicar logo em seguida
        showToastWithUndo('Item excluído.', () => {
            if (subIndex === null) {
                card.checklist.splice(itemIndex, 0, removed);
            } else {
                if (!card.checklist[itemIndex].subItems) card.checklist[itemIndex].subItems = [];
                card.checklist[itemIndex].subItems.splice(subIndex, 0, removed);
            }
            persistCard(card);
            openViewModal(card.id);
            renderBoard();
        });
    });
}

let currentSortOrder = '';

// Ordena post-its: se o usuário escolheu um critério (data/prioridade) no
// seletor "Ordenar", usa esse critério; senão, usa a ordem manual de
// arrastar (sortByPosition).
function sortCards(cards) {
    if (currentSortOrder === '') {
        return sortByPosition(cards);
    }

    if (currentSortOrder === 'dueDate_asc' || currentSortOrder === 'dueDate_desc') {
        const dir = currentSortOrder === 'dueDate_asc' ? 1 : -1;
        return [...cards].sort((a, b) => {
            // Post-its sem prazo sempre vão pro final, independente da direção
            if (!a.dueDate && !b.dueDate) return 0;
            if (!a.dueDate) return 1;
            if (!b.dueDate) return -1;
            return a.dueDate < b.dueDate ? -1 * dir : a.dueDate > b.dueDate ? 1 * dir : 0;
        });
    }

    if (currentSortOrder === 'priority_asc' || currentSortOrder === 'priority_desc') {
        const rank = { baixa: 1, media: 2, alta: 3 };
        const dir = currentSortOrder === 'priority_asc' ? 1 : -1;
        return [...cards].sort((a, b) => {
            const rankA = rank[a.priority] || 0;
            const rankB = rank[b.priority] || 0;
            return (rankA - rankB) * dir;
        });
    }

    return sortByPosition(cards);
}

// Ordena post-its pela posição manual (arrastar pra reordenar). Post-its
// sem posição definida (criados antes dessa funcionalidade existir) caem
// pelo horário de criação, então continuam aparecendo numa ordem estável.
function sortByPosition(cards) {
    return [...cards].sort((a, b) => {
        const posA = typeof a.position === 'number' ? a.position : (a.createdAt || 0);
        const posB = typeof b.position === 'number' ? b.position : (b.createdAt || 0);
        return posA - posB;
    });
}

// Transforma links (http://, https://, www.) dentro de um texto já escapado
// em links clicáveis, que abrem em nova aba.
// Devolve a URL do favicon (ícone) de um site, usando um serviço público do
// Google que busca o ícone de qualquer domínio sem precisar acessar o site.
function getFaviconUrl(hostname) {
    return `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`;
}

function linkifyText(str) {
    const escaped = escapeHtml(str);
    return escaped.replace(
        /((https?:\/\/|www\.)[^\s<]+)/gi,
        (match) => {
            const href = match.startsWith('http') ? match : `https://${match}`;
            let hostname = '';
            try { hostname = new URL(href).hostname; } catch (e) { /* url inválida, sem favicon */ }
            const favicon = hostname
                ? `<img src="${getFaviconUrl(hostname)}" alt="" class="link-favicon">`
                : '';
            return `<a href="${href}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation();">${favicon}${match}</a>`;
        }
    );
}

function handleToggleChecklist(cardId, itemIndex) {
    toggleChecklistItem(cardId, itemIndex);
    renderBoard();
}

function handleDeleteCard(cardId) {
    deleteCardById(cardId);
    renderBoard();
}

// ==========================================
// MODAL DE POST-IT: CRIAR / EDITAR
// ==========================================

function populatePersonSelect(selectedId) {
    const select = document.getElementById('targetPersonSelect');
    select.innerHTML = '';

    state.people.forEach(person => {
        const option = document.createElement('option');
        option.value = person.id;
        option.textContent = person.name;
        if (person.id === selectedId) option.selected = true;
        select.appendChild(option);
    });
}

// ==========================================
// MODAL DE PESSOA: CRIAR / EDITAR
// ==========================================

// Só cria coluna de PESSOA. A criação de "Aba de Concluído" foi removida —
// as abas que já existem seguem funcionando (e ainda podem ser renomeadas por
// openPersonModalForEdit, que continua respeitando o person.isDone delas).
function openPersonModalForCreate() {
    document.getElementById('personModalTitle').textContent = 'Adicionar Membro da Equipe';
    document.getElementById('personFormSubmitBtn').textContent = 'Criar Coluna de Tarefas';
    document.getElementById('editingPersonId').value = '';
    document.getElementById('personIsDoneInput').value = '';
    document.getElementById('personNameInput').value = '';
    document.getElementById('personNameInput').placeholder = 'Ex: Roberto (Engenharia)';
    document.getElementById('personAvatarInput').value = '';
    document.getElementById('personAvatarPreview').innerHTML = '';
    document.getElementById('personModal').style.display = 'flex';
    document.getElementById('personNameInput').focus();
    document.getElementById('personNameInput').select();
}

function openPersonModalForEdit(personId) {
    const person = state.people.find(p => p.id === personId);
    if (!person) return;

    document.getElementById('personModalTitle').textContent = person.isDone ? 'Editar Aba de Concluído' : 'Editar Membro da Equipe';
    document.getElementById('personFormSubmitBtn').textContent = 'Salvar Alterações';
    document.getElementById('editingPersonId').value = person.id;
    document.getElementById('personIsDoneInput').value = person.isDone ? 'true' : '';
    document.getElementById('personNameInput').value = person.name;
    document.getElementById('personNameInput').placeholder = 'Ex: Roberto (Engenharia)';
    document.getElementById('personAvatarInput').value = '';
    renderPersonAvatarPreview(person);
    document.getElementById('personModal').style.display = 'flex';
}

function renderPersonAvatarPreview(person) {
    const preview = document.getElementById('personAvatarPreview');
    if (person.avatarUrl) {
        preview.innerHTML = `<img src="${person.avatarUrl}" alt="${escapeHtml(person.name)}"><button type="button" id="removeAvatarBtn">Remover foto</button>`;
        document.getElementById('removeAvatarBtn').addEventListener('click', () => {
            removePersonAvatar(person.id);
            renderPersonAvatarPreview(state.people.find(p => p.id === person.id));
            renderBoard();
        });
    } else {
        preview.innerHTML = '';
    }
}

// ==========================================
// RASCUNHO DO FORMULÁRIO DE TAREFA
// ==========================================
// Rede de segurança pra não perder o que já foi digitado. Guarda o conteúdo
// do formulário no próprio navegador enquanto a pessoa escreve, e devolve na
// próxima vez que o mesmo formulário for aberto.
//
// Cobre fechar no X sem querer, recarregar a página, queda de energia e aba
// fechada por engano. É no localStorage de propósito: é rascunho pessoal e
// ainda não é uma tarefa — não faz sentido mandar pro servidor nem aparecer
// pros outros.
//
// Uma chave por departamento E por tarefa: editar a tarefa A e a B ao mesmo
// tempo não mistura os rascunhos, e "nova tarefa" tem a chave dela.
function chaveDoRascunho(editingId) {
    const alvo = editingId || 'nova';
    return `mse_card_draft_${CURRENT_DEPARTMENT}_${alvo}`;
}

// Campos de texto/seleção do formulário. Anexos, capa e campos
// personalizados ficam de fora: arquivo não dá pra guardar em texto, e a capa
// em base64 estourava o limite do localStorage sozinha.
const CAMPOS_DO_RASCUNHO = [
    'targetPersonSelect', 'cardTitle', 'cardResumo', 'cardDesc',
    'cardColor', 'cardPriority', 'cardDueDate', 'cardStartDate'
];

function rascunhoEstaVazio(dados) {
    // Só conta como rascunho se tiver texto de verdade. Sem isso, abrir e
    // fechar o formulário sem escrever nada já deixaria um "rascunho" com as
    // opções padrão dos seletores.
    return !['cardTitle', 'cardResumo', 'cardDesc'].some(id => (dados.campos[id] || '').trim());
}

function salvarRascunhoDaTarefa() {
    const form = document.getElementById('newCardForm');
    if (!form) return;

    const editingId = document.getElementById('editingCardId').value;
    const dados = { campos: {}, labelIds: [], stickerId: null, ts: Date.now() };

    CAMPOS_DO_RASCUNHO.forEach(id => {
        const el = document.getElementById(id);
        if (el) dados.campos[id] = el.value;
    });

    try {
        dados.labelIds = readSelectedLabelIds();
        dados.stickerId = selectedStickerId;
    } catch (err) { /* pickers ainda não montados — segue sem eles */ }

    try {
        if (rascunhoEstaVazio(dados)) {
            localStorage.removeItem(chaveDoRascunho(editingId));
        } else {
            localStorage.setItem(chaveDoRascunho(editingId), JSON.stringify(dados));
        }
    } catch (err) {
        // Janela privada ou armazenamento cheio: o formulário continua
        // funcionando, só não guarda rascunho.
        console.warn('Não foi possível guardar o rascunho:', err);
    }
}

function lerRascunhoDaTarefa(editingId) {
    try {
        const cru = localStorage.getItem(chaveDoRascunho(editingId));
        if (!cru) return null;
        const dados = JSON.parse(cru);
        return (dados && dados.campos) ? dados : null;
    } catch (err) {
        return null;
    }
}

function descartarRascunhoDaTarefa(editingId) {
    try {
        localStorage.removeItem(chaveDoRascunho(editingId));
    } catch (err) { /* sem localStorage, nada a limpar */ }
    const aviso = document.getElementById('cardDraftNotice');
    if (aviso) aviso.style.display = 'none';
}

// Coloca o rascunho de volta no formulário. Chamada DEPOIS de o formulário
// já ter sido preenchido (em branco, na criação; com a tarefa, na edição),
// então o que estiver guardado tem prioridade — é o mais recente.
function restaurarRascunhoDaTarefa(editingId) {
    const aviso = document.getElementById('cardDraftNotice');
    const dados = lerRascunhoDaTarefa(editingId);

    if (!dados) {
        if (aviso) aviso.style.display = 'none';
        return;
    }

    CAMPOS_DO_RASCUNHO.forEach(id => {
        const el = document.getElementById(id);
        if (el && dados.campos[id] !== undefined) el.value = dados.campos[id];
    });

    if (Array.isArray(dados.labelIds)) renderLabelPicker(dados.labelIds);
    if (dados.stickerId !== undefined) renderStickerPicker(dados.stickerId);
    updateChecklistLineNumbers();

    if (aviso) {
        const quando = new Date(dados.ts || Date.now());
        const texto = document.getElementById('cardDraftNoticeText');
        if (texto) {
            texto.textContent = `Rascunho recuperado de ${quando.toLocaleDateString('pt-BR')} às `
                + quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        }
        aviso.style.display = 'flex';
    }
}

// Liga o salvamento automático enquanto a pessoa digita. Só uma vez, na
// inicialização — os campos não são recriados, então basta escutar neles.
let rascunhoTimer = null;

function ligarRascunhoAutomatico() {
    const form = document.getElementById('newCardForm');
    if (!form) return;

    const agendarSalvamento = () => {
        // Espera parar de digitar: salvar a cada tecla gravaria no
        // localStorage centenas de vezes à toa.
        clearTimeout(rascunhoTimer);
        rascunhoTimer = setTimeout(salvarRascunhoDaTarefa, 600);
    };

    CAMPOS_DO_RASCUNHO.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', agendarSalvamento);
        el.addEventListener('change', agendarSalvamento);
    });

    // Fechar/recarregar a aba salva na hora, sem esperar o tempo do timer
    window.addEventListener('beforeunload', () => {
        const modal = document.getElementById('cardModal');
        if (modal && modal.style.display === 'flex') salvarRascunhoDaTarefa();
    });

    const descartarBtn = document.getElementById('discardCardDraftBtn');
    if (descartarBtn) {
        descartarBtn.addEventListener('click', () => {
            const editingId = document.getElementById('editingCardId').value;
            showConfirm('Descartar o rascunho e limpar o formulário?', () => {
                descartarRascunhoDaTarefa(editingId);
                if (editingId) {
                    openCardModalForEdit(editingId); // volta pro conteúdo salvo da tarefa
                } else {
                    openCardModalForCreate();
                }
            });
        });
    }
}

function openCardModalForCreate(opcoes) {
    // Aberto pelo "+ Novo item" da aba Reuniões: a tarefa criada entra lá, na coluna clicada
    criandoParaReuniao = (opcoes && opcoes.reuniaoStatus) || null;
    const colunaReuniao = REUNIAO_COLUNAS.find(col => col.key === criandoParaReuniao);
    document.getElementById('cardModalTitle').innerHTML = colunaReuniao
        ? `<i class="fa-solid fa-users"></i> Novo item de Reunião (${colunaReuniao.label})`
        : '<i class="fa-solid fa-thumbtack"></i> Criar Nova Tarefa';
    document.getElementById('cardFormSubmitBtn').innerHTML = '<i class="fa-solid fa-plus"></i> Adicionar Tarefa';
    document.getElementById('editingCardId').value = '';
    document.getElementById('newCardForm').reset();
    // Tarefa nova: qualquer um preenche as datas (a trava vale só pra edição)
    document.getElementById('cardDueDate').disabled = false;
    document.getElementById('cardStartDate').disabled = false;
    document.getElementById('cardDueDate').required = false;
    document.getElementById('cardStartDate').required = true;
    updateChecklistLineNumbers();
    document.getElementById('existingAttachmentsList').innerHTML = '';
    document.getElementById('commentsSection').style.display = 'none';
    document.getElementById('templateSelectGroup').style.display = 'flex';
    populateTemplateSelect();
    populatePersonSelect(null);
    renderCustomFieldsInputs();
    renderLabelPicker();
    renderDeptoPicker();
    renderPessoasTagPicker();
    renderStickerPicker();
    renderCoverPreview(null);
    document.getElementById('cardCoverInput').value = '';
    restaurarRascunhoDaTarefa('');
    // Início já vem com a data de hoje (dá pra trocar); rascunho salvo tem prioridade
    const inicioEl = document.getElementById('cardStartDate');
    if (!inicioEl.value) inicioEl.value = relatorioHojeISO();
    preencherPosicaoDoFormulario(); // depois do rascunho: ele pode trocar a pessoa
    limparAnexosPendentes();
    document.getElementById('cardModal').style.display = 'flex';
}

function openCardModalForEdit(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    document.getElementById('cardModalTitle').innerHTML = '<i class="fa-solid fa-pen"></i> Editar Tarefa';
    document.getElementById('cardFormSubmitBtn').innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Salvar Alterações';
    document.getElementById('editingCardId').value = card.id;
    document.getElementById('templateSelectGroup').style.display = 'none';

    populatePersonSelect(card.personId);
    document.getElementById('cardTitle').value = card.title;
    document.getElementById('cardDesc').value = card.checklist.map(i => i.text).join('\n');
    updateChecklistLineNumbers();
    document.getElementById('cardColor').value = card.color;
    document.getElementById('cardPriority').value = card.priority;
    document.getElementById('cardDueDate').value = card.dueDate || '';
    document.getElementById('cardStartDate').value = card.startDate || '';
    document.getElementById('cardDueDate').disabled = false;
    document.getElementById('cardStartDate').disabled = false;
    document.getElementById('cardDueDate').required = false;
    document.getElementById('cardStartDate').required = false;
    document.getElementById('cardResumo').value = card.resumo || '';
    document.getElementById('cardAttachments').value = '';

    renderExistingAttachments(card);
    renderCustomFieldsInputs(card.customValues);
    renderLabelPicker(card.labelIds);
    renderDeptoPicker(card.departamentos);
    renderPessoasTagPicker(card.assignees);
    renderStickerPicker(card.stickerId);
    document.getElementById('cardCoverInput').value = '';
    renderCoverPreview(card.coverImage);

    document.getElementById('commentsSection').style.display = 'block';
    renderCommentsList(card.id);

    restaurarRascunhoDaTarefa(card.id);
    preencherPosicaoDoFormulario(); // editando: o campo some (a posição muda pelo post-it aberto)
    limparAnexosPendentes();
    document.getElementById('cardModal').style.display = 'flex';
}

function openViewModal(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    if (!card) return;

    const modal = document.getElementById('viewCardModal');
    modal.dataset.cardId = cardId;
    // Resumo e e-mail começam fechados em todo post-it que se abre.
    paineisAbertos.email = false;

    const coverEl = document.getElementById('viewCardCover');
    if (card.coverImage) {
        coverEl.src = card.coverImage;
        coverEl.style.display = 'block';
    } else {
        coverEl.style.display = 'none';
    }

    document.getElementById('viewCardColorDot').className = `view-color-dot ${card.color}`;
    document.getElementById('viewCardTitle').textContent = card.title;

    const stickerEl = document.getElementById('viewCardSticker');
    const sticker = getStickerById(card.stickerId);
    if (sticker) {
        stickerEl.innerHTML = `<i class="fa-solid ${sticker.icon}"></i>`;
        stickerEl.title = sticker.label;
        stickerEl.style.display = 'inline-block';
    } else {
        stickerEl.style.display = 'none';
    }

    const starBtn = document.getElementById('viewStarBtn');
    starBtn.classList.toggle('is-starred', !!card.starred);
    starBtn.onclick = () => {
        toggleStar(card.id);
        starBtn.classList.toggle('is-starred');
        renderBoard();
    };

    const reuBtn = document.getElementById('viewReuniaoBtn');
    if (reuBtn) {
        reuBtn.style.display = isObserver ? 'none' : '';
        reuBtn.classList.toggle('is-on', !!card.reuniao);
        reuBtn.title = card.reuniao ? 'Tirar das Reuniões' : 'Enviar para Reuniões';
        reuBtn.dataset.reuniaoCard = card.id;
        reuBtn.onclick = () => alternarReuniao(card.id);
    }

    const cardLabels = (card.labelIds || []).map(id => state.labels.find(l => l.id === id)).filter(Boolean);
    document.getElementById('viewCardLabels').innerHTML = cardLabels.map(l =>
        `<span class="label-chip" style="background:${l.color}">${escapeHtml(l.name)}</span>`
    ).join('');

    // Tags: prioridade + prazo
    let tagsHtml = '';
    const priorityLabel = { baixa: 'Baixa', media: 'Média', alta: 'Alta' }[card.priority] || '';
    tagsHtml += `<span class="tag tag-priority-${card.priority}">${priorityLabel}</span>`;

    if (card.dueDate) {
        let dueClass = 'tag-due';
        if (isOverdue(card)) dueClass = 'tag-due-overdue';
        else if (isDueSoon(card)) dueClass = 'tag-due-soon';
        const [y, m, d] = card.dueDate.split('-');
        tagsHtml += `<span class="tag ${dueClass}"><i class="fa-solid fa-calendar-days"></i> ${d}/${m}/${y}</span>`;
    }
    if (card.startDate) {
        const [ys, ms, ds] = card.startDate.split('-');
        tagsHtml += `<span class="tag" style="background:var(--bg); color:var(--text-primary);"><i class="fa-solid fa-circle-dot" style="color:#22c55e;"></i> Início: ${ds}/${ms}/${ys}</span>`;
    }
    tagsHtml += (card.departamentos || []).map(d => `<span class="tag tag-depto">${escapeHtml(d)}</span>`).join('');
    document.getElementById('viewCardTags').innerHTML = tagsHtml;

    document.getElementById('viewCardProgress').innerHTML = buildProgressBarHtml(getProgress(card), card);

    // Resumo — editável por duplo clique, igual ao título e aos itens do
    // checklist. Quem só observa não edita: pra essa pessoa a caixa some
    // quando não há resumo escrito, em vez de mostrar um convite pra editar.
    renderViewCardResumo(card);

    // Checklist (clicável direto na visualização, com edição por duplo clique e sub-checklists)
    renderViewCardChecklist(card);

    // Campos Personalizados
    const customFieldsSection = document.getElementById('viewCardCustomFieldsSection');
    const customFieldsContainer = document.getElementById('viewCardCustomFields');
    const cardCustomValues = card.customValues || {};
    const fieldsWithValues = state.customFields.filter(f => cardCustomValues[f.id] !== undefined && cardCustomValues[f.id] !== '');

    if (fieldsWithValues.length > 0) {
        customFieldsSection.style.display = 'block';
        customFieldsContainer.innerHTML = fieldsWithValues.map(f => {
            let displayValue = cardCustomValues[f.id];
            if (f.type === 'moeda') displayValue = `R$ ${parseFloat(displayValue).toFixed(2)}`;
            return `<span class="tag tag-due">${escapeHtml(f.name)}: ${escapeHtml(String(displayValue))}</span>`;
        }).join('');
    } else {
        customFieldsSection.style.display = 'none';
    }

    // Anexos
    const attachSection = document.getElementById('viewCardAttachmentsSection');
    const attachContainer = document.getElementById('viewCardAttachments');
    if (card.attachments && card.attachments.length > 0) {
        attachSection.style.display = 'block';
        attachContainer.innerHTML = card.attachments.map(att => {
            if (att.isImage) {
                return `<a href="${att.url}" target="_blank" title="Clique para ampliar: ${escapeHtml(att.name)}"><img src="${att.url}" class="attachment-img" alt="${escapeHtml(att.name)}"></a>`;
            }
            return `<a href="${att.url}" target="_blank" download="${escapeHtml(att.name)}" class="attachment-doc" title="${escapeHtml(att.name)}"><i class="fa-solid fa-file"></i> ${escapeHtml(att.name)}</a>`;
        }).join('');
    } else {
        attachSection.style.display = 'none';
    }

    document.getElementById('viewCardAuthor').innerHTML = `<i class="fa-solid fa-user"></i> ${escapeHtml(card.author || '')}`;
    if (card.assignees && card.assignees.length > 0) {
        document.getElementById('viewCardAuthor').textContent += ` — Atribuído(s): ${card.assignees.join(', ')}`;
    }

    renderViewCommentsList(cardId);
    preencherMoverPara(card);
    renderTagsDoCardAberto(card);
    prepararPainelEmail(card);

    modal.style.display = 'flex';
    // Só dá pra medir o post-it (e cravar os painéis e os botõezinhos do
    // lado dele) depois que o modal está visível.
    atualizarPaineis();
}

function renderViewCommentsList(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    const list = document.getElementById('viewCommentsList');
    if (!card) { list.innerHTML = ''; return; }

    if (card.comments.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.9rem;">Nenhum comentário ainda.</p>';
        return;
    }

    list.innerHTML = card.comments.map(c => {
        const date = new Date(c.date);
        const dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        return `
            <div class="comment-item">
                <div class="comment-meta">
                    <span class="comment-author">${escapeHtml(c.author)}</span>
                    <span>${dateStr}</span>
                </div>
                <div>${linkifyText(c.text)}</div>
            </div>
        `;
    }).join('');

    list.scrollTop = list.scrollHeight;
}

// ==========================================
// COLAR E ARRASTAR IMAGENS NO FORMULÁRIO DE TAREFA
// ==========================================
// Um print vindo do Ctrl+V não é um arquivo em disco: chega como um Blob na
// área de transferência, sem nome. Aqui ele vira um File de verdade e entra
// na MESMA lista do <input type="file">, em vez de virar uma segunda lista
// paralela — assim o envio (processFiles) continua sendo um caminho só, e
// tanto faz se a imagem veio colada, arrastada ou escolhida no seletor.
//
// O truque é o DataTransfer: é a única forma de escrever em input.files.

// Nome pra imagem colada, que vem sem nome nenhum. Leva data, hora E um
// sufixo curto: sem o sufixo, duas imagens coladas dentro do mesmo segundo
// ficavam com nome, tamanho e horário iguais e a segunda era descartada pelo
// filtro de duplicados logo abaixo.
let contadorDeColagens = 0;

function nomeParaImagemColada(tipoMime) {
    const ext = (tipoMime && tipoMime.split('/')[1] ? tipoMime.split('/')[1] : 'png')
        .replace('jpeg', 'jpg')
        .split('+')[0];
    const d = new Date();
    const dois = n => String(n).padStart(2, '0');
    contadorDeColagens++;
    return `colado-${d.getFullYear()}${dois(d.getMonth() + 1)}${dois(d.getDate())}`
        + `-${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}`
        + `-${contadorDeColagens}.${ext}`;
}

// Lista do que está pra ser enviado. É a FONTE DA VERDADE, e não o
// input.files, por um motivo que custou um bug: ao escolher arquivos pela
// segunda vez, o navegador SUBSTITUI a seleção do <input type="file"> em vez
// de somar. Quem lia o input como base perdia a primeira leva — era isso que
// apagava as imagens já anexadas quando se clicava em "Escolher arquivos" de
// novo antes de salvar.
let anexosPendentesDaTarefa = [];

// Escreve a lista de volta no input: é de lá que o envio (processFiles) lê no
// submit, e DataTransfer é a única forma de montar um FileList na mão.
// Atribuir input.files por código não dispara "change", então isso não
// realimenta o próprio ouvinte.
function sincronizarInputComPendentes() {
    const input = document.getElementById('cardAttachments');
    if (!input) return;
    const dt = new DataTransfer();
    anexosPendentesDaTarefa.forEach(f => dt.items.add(f));
    input.files = dt.files;
}

function limparAnexosPendentes() {
    anexosPendentesDaTarefa = [];
    sincronizarInputComPendentes();
    renderPendingAttachments();
}

// Soma arquivos à lista (venham do seletor, de Ctrl+V ou de arrastar).
function anexarArquivosAoInput(input, novosArquivos) {
    if (!novosArquivos || novosArquivos.length === 0) return 0;

    let adicionados = 0;
    Array.from(novosArquivos).forEach(f => {
        if (!f) return;
        // Evita duplicar o mesmo arquivo escolhido de novo sem querer no
        // seletor. Não vale pra imagem colada: duas capturas da mesma tela
        // têm o mesmo tamanho e seriam descartadas, mesmo sendo colagens
        // diferentes de propósito — por isso o nome delas já sai único.
        // Imagem colada ganha nome novo a cada vez, então compara pelo conteúdo
        // (tipo + tamanho exato em bytes): alguns programas mandam o mesmo
        // print duas vezes num único Ctrl+V, e aí 2 imagens viravam 4.
        const ehColada = f.name.indexOf('colado-') === 0;
        const repetido = anexosPendentesDaTarefa.some(j => ehColada
            ? (j.name.indexOf('colado-') === 0 && j.type === f.type && j.size === f.size)
            : (j.name === f.name && j.size === f.size && j.lastModified === f.lastModified)
        );
        if (repetido) return;
        anexosPendentesDaTarefa.push(f);
        adicionados++;
    });

    sincronizarInputComPendentes();
    return adicionados;
}

function removerArquivoDoInput(input, indice) {
    anexosPendentesDaTarefa.splice(indice, 1);
    sincronizarInputComPendentes();
}

// Miniaturas do que ainda não foi enviado. Sem isso, colar é um ato cego:
// nada na tela muda e a pessoa não sabe se funcionou nem quantas já colou.
function renderPendingAttachments() {
    const box = document.getElementById('pendingAttachmentsList');
    const input = document.getElementById('cardAttachments');
    if (!box || !input) return;

    const arquivos = anexosPendentesDaTarefa;
    if (arquivos.length === 0) {
        box.innerHTML = '';
        return;
    }

    box.innerHTML = `
        <span class="pending-attachments-count">${arquivos.length} arquivo(s) a enviar</span>
        ${arquivos.map((f, i) => {
            const ehImagem = f.type.startsWith('image/');
            const miniatura = ehImagem
                ? `<img class="pending-attachment-thumb" alt="" data-preview="${i}">`
                : `<span class="pending-attachment-thumb pending-attachment-doc"><i class="fa-solid fa-file"></i></span>`;
            return `
                <span class="pending-attachment" title="${escapeHtml(f.name)}">
                    ${miniatura}
                    <span class="pending-attachment-name">${escapeHtml(f.name)}</span>
                    <button type="button" data-remover="${i}" title="Tirar este arquivo">&times;</button>
                </span>
            `;
        }).join('')}
    `;

    // As miniaturas são geradas depois de montar o HTML porque cada uma
    // precisa de uma URL temporária própria, revogada ao trocar de lista.
    box.querySelectorAll('img[data-preview]').forEach(img => {
        const f = arquivos[parseInt(img.dataset.preview, 10)];
        if (!f) return;
        const url = URL.createObjectURL(f);
        img.src = url;
        img.addEventListener('load', () => URL.revokeObjectURL(url), { once: true });
    });

    box.querySelectorAll('button[data-remover]').forEach(btn => {
        btn.addEventListener('click', () => {
            removerArquivoDoInput(input, parseInt(btn.dataset.remover, 10));
            renderPendingAttachments();
        });
    });
}

// Pega as imagens de um evento de colar/arrastar. Um Ctrl+V de print traz
// o Blob em clipboardData.files na maioria dos navegadores; quando não traz,
// ainda dá pra achar em .items.
function extrairImagensDoEvento(e) {
    const dados = e.clipboardData || e.dataTransfer;
    if (!dados) return [];

    const achados = [];

    if (dados.files && dados.files.length > 0) {
        Array.from(dados.files).forEach(f => achados.push(f));
    } else if (dados.items) {
        Array.from(dados.items).forEach(item => {
            if (item.kind !== 'file') return;
            const f = item.getAsFile();
            if (f) achados.push(f);
        });
    }

    // Print colado chega sem nome ("image.png" ou vazio) — renomeia pra dar
    // pra distinguir um do outro depois, dentro do post-it.
    return achados.map(f => {
        if (!f.type.startsWith('image/')) return f;
        if (f.name && f.name !== 'image.png' && f.name !== 'blob') return f;
        return new File([f], nomeParaImagemColada(f.type), { type: f.type, lastModified: Date.now() });
    });
}

function ligarColarImagensNaTarefa() {
    const modal = document.getElementById('cardModal');
    const input = document.getElementById('cardAttachments');
    const zona = document.getElementById('cardPasteZone');
    if (!modal || !input) return;

    const receber = (arquivos, origem) => {
        const n = anexarArquivosAoInput(input, arquivos);
        if (n > 0) {
            renderPendingAttachments();
            showToast(`${n} arquivo(s) ${origem}.`, 'success');
        }
        return n;
    };

    // Colar valendo no modal inteiro: a pessoa acabou de escrever o título e
    // dá Ctrl+V — não faz sentido exigir que clique numa caixa antes.
    modal.addEventListener('paste', (e) => {
        if (modal.style.display !== 'flex') return;

        const arquivos = extrairImagensDoEvento(e);
        if (arquivos.length === 0) return; // colou texto: deixa o campo tratar

        // Só toma o evento pra si quando tem arquivo mesmo, pra não atrapalhar
        // um Ctrl+V de texto dentro do título ou do checklist.
        e.preventDefault();
        receber(arquivos, 'colado(s)');
    });

    // Arrastar da área de trabalho direto pra caixa
    if (zona) {
        ['dragenter', 'dragover'].forEach(ev => {
            zona.addEventListener(ev, (e) => {
                e.preventDefault();
                zona.classList.add('is-over');
            });
        });
        ['dragleave', 'drop'].forEach(ev => {
            zona.addEventListener(ev, () => zona.classList.remove('is-over'));
        });
        zona.addEventListener('drop', (e) => {
            e.preventDefault();
            receber(extrairImagensDoEvento(e), 'adicionado(s)');
        });
        // Clicar na caixa dá foco nela, pra o Ctrl+V cair aqui
        zona.addEventListener('click', () => zona.focus());
    }

    // Escolher pelo seletor SOMA à lista. Nesse ponto input.files já contém
    // só o que acabou de ser escolhido (o navegador trocou a seleção), então
    // o que estava antes vem da nossa lista, não do input.
    input.addEventListener('change', () => {
        const escolhidos = Array.from(input.files);
        if (escolhidos.length === 0) return;
        const n = anexarArquivosAoInput(input, escolhidos);
        renderPendingAttachments();
        if (n > 0 && anexosPendentesDaTarefa.length > n) {
            showToast(`${n} arquivo(s) somado(s) aos anteriores.`, 'success');
        }
    });
}

function renderExistingAttachments(card) {
    const container = document.getElementById('existingAttachmentsList');
    container.innerHTML = '';

    card.attachments.forEach((att, index) => {
        const chip = document.createElement('span');
        chip.className = 'existing-attachment-chip';
        chip.innerHTML = `<i class="fa-solid fa-paperclip"></i> ${escapeHtml(att.name)} <button type="button" title="Remover anexo">&times;</button>`;
        chip.querySelector('button').addEventListener('click', () => {
            removeAttachment(card.id, index);
            renderExistingAttachments(state.cards.find(c => c.id === card.id));
        });
        container.appendChild(chip);
    });
}

function renderCommentsList(cardId) {
    const card = state.cards.find(c => c.id === cardId);
    const list = document.getElementById('commentsList');
    if (!card) { list.innerHTML = ''; return; }

    if (card.comments.length === 0) {
        list.innerHTML = '<p style="color:var(--text-muted); font-size:0.82rem;">Nenhum comentário ainda.</p>';
        return;
    }

    list.innerHTML = card.comments.map(c => {
        const date = new Date(c.date);
        const dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        return `
            <div class="comment-item">
                <div class="comment-meta">
                    <span class="comment-author">${escapeHtml(c.author)}</span>
                    <span>${dateStr}</span>
                </div>
                <div>${linkifyText(c.text)}</div>
            </div>
        `;
    }).join('');

    list.scrollTop = list.scrollHeight;
}

// ==========================================
// DRAG & DROP & CONTADORES
// ==========================================

// ==========================================
// ROLAGEM AUTOMÁTICA ENQUANTO ARRASTA UM POST-IT
// ==========================================
// Arrastar só alcançava o que já estava na tela: pra levar um post-it lá pra
// cima da coluna, ou pra uma pessoa que está fora do campo de visão, não
// tinha como — segurar o card não rolava nada, e soltar pra rolar na mão
// perdia o arraste.
//
// Agora, enquanto o card está na mão, chegar perto de uma borda rola sozinho:
// as bordas de cima/baixo rolam a COLUNA sob o cursor, e as dos lados rolam a
// faixa de colunas. É o mesmo gesto do Trello.
//
// Por que um laço de animação e não o próprio evento: o "dragover" só dispara
// quando o mouse MEXE. Parado na borda esperando rolar, ele não dispara mais
// e a rolagem travava. O laço roda sozinho a cada quadro, usando a última
// posição conhecida do cursor.

const ARRASTO_MARGEM = 90;   // a que distância da borda a rolagem começa (px)
const ARRASTO_VELOCIDADE = 22; // quanto rola por quadro, no máximo (px)

let arrastoPos = null;      // última posição do cursor { x, y }
let arrastoLoopId = null;

// Quanto rolar, de 0 a 1, conforme o cursor entra na faixa da borda: encostou
// na margem começa devagar, colado na borda vai no máximo. Sem essa rampa a
// rolagem liga no talo e passa do ponto.
function forcaDaBorda(distancia) {
    if (distancia >= ARRASTO_MARGEM) return 0;
    return (ARRASTO_MARGEM - Math.max(distancia, 0)) / ARRASTO_MARGEM;
}

// Rola um elemento se o cursor estiver perto das bordas dele.
function rolarSePertoDaBorda(el, pos, { vertical = false, horizontal = false }) {
    if (!el) return;
    const r = el.getBoundingClientRect();

    // Só conta se o cursor estiver dentro do elemento (com uma folga)
    const dentro = pos.x >= r.left - 40 && pos.x <= r.right + 40
        && pos.y >= r.top - 40 && pos.y <= r.bottom + 40;
    if (!dentro) return;

    if (vertical && el.scrollHeight > el.clientHeight) {
        const paraCima = forcaDaBorda(pos.y - r.top);
        const paraBaixo = forcaDaBorda(r.bottom - pos.y);
        if (paraCima > 0) el.scrollTop -= ARRASTO_VELOCIDADE * paraCima;
        else if (paraBaixo > 0) el.scrollTop += ARRASTO_VELOCIDADE * paraBaixo;
    }

    if (horizontal && el.scrollWidth > el.clientWidth) {
        const paraEsquerda = forcaDaBorda(pos.x - r.left);
        const paraDireita = forcaDaBorda(r.right - pos.x);
        if (paraEsquerda > 0) el.scrollLeft -= ARRASTO_VELOCIDADE * paraEsquerda;
        else if (paraDireita > 0) el.scrollLeft += ARRASTO_VELOCIDADE * paraDireita;
    }
}

function passoDaRolagemDeArrasto() {
    if (!arrastoPos) return;

    // Colunas: a que está sob o cursor rola na vertical. Usa
    // elementFromPoint porque é o jeito de saber sobre QUAL coluna o card
    // está passando agora, sem depender de eventos de cada uma.
    const sob = document.elementFromPoint(arrastoPos.x, arrastoPos.y);
    const coluna = sob && sob.closest ? sob.closest('.column') : null;
    if (coluna) rolarSePertoDaBorda(coluna, arrastoPos, { vertical: true });

    // A faixa de colunas rola na horizontal, pra alcançar outra pessoa
    const grade = document.getElementById('peopleGrid');
    if (grade) rolarSePertoDaBorda(grade, arrastoPos, { horizontal: true });

    // A página das Pendências por Pessoa rola a coluna do kanban
    const colPend = sob && sob.closest ? sob.closest('.pend-col-body') : null;
    if (colPend) rolarSePertoDaBorda(colPend, arrastoPos, { vertical: true });

    // E, se nada disso resolver, rola a janela — cobre telas baixas onde o
    // alvo está fora da área visível inteira.
    const alturaJanela = window.innerHeight;
    const cima = forcaDaBorda(arrastoPos.y);
    const baixo = forcaDaBorda(alturaJanela - arrastoPos.y);
    if (!coluna && !colPend) {
        if (cima > 0) window.scrollBy(0, -ARRASTO_VELOCIDADE * cima);
        else if (baixo > 0) window.scrollBy(0, ARRASTO_VELOCIDADE * baixo);
    }

    arrastoLoopId = requestAnimationFrame(passoDaRolagemDeArrasto);
}

function iniciarRolagemDeArrasto() {
    if (arrastoLoopId !== null) return;
    arrastoLoopId = requestAnimationFrame(passoDaRolagemDeArrasto);
}

function pararRolagemDeArrasto() {
    if (arrastoLoopId !== null) cancelAnimationFrame(arrastoLoopId);
    arrastoLoopId = null;
    arrastoPos = null;
}

// Acompanha o cursor durante o arraste. É no document e em captura pra valer
// em qualquer lugar da tela, inclusive por cima de elementos que param a
// propagação do evento.
document.addEventListener('dragover', (e) => {
    arrastoPos = { x: e.clientX, y: e.clientY };
}, true);

// Segurança: se o arraste terminar fora de um alvo válido, o dragend do card
// pode não disparar. Esses dois garantem que o laço sempre para.
document.addEventListener('drop', pararRolagemDeArrasto, true);
document.addEventListener('dragend', pararRolagemDeArrasto, true);


// ==========================================
// MOVER PELO POST-IT ABERTO (sem arrastar)
// ==========================================
// As mesmas raias da coluna de uma pessoa, na ordem em que aparecem lá.
const RAIAS_PARA_MOVER = [
    { key: 'todo', label: 'Fazendo' },
    { key: 'afazer', label: 'A Fazer' },
    { key: 'testing', label: 'Em Teste' },
    { key: 'paused', label: 'Pausado' },
    { key: 'done', label: 'Concluída' }
];

// Preenche os seletores com a posição atual do post-it já escolhida.
function preencherMoverPara(card) {
    const secao = document.getElementById('viewMoveSection');
    const selPessoa = document.getElementById('viewMovePerson');
    const selRaia = document.getElementById('viewMoveLane');
    const selPosicao = document.getElementById('viewMovePosition');
    if (!secao || !selPessoa || !selRaia) return;

    // Observador não move nada
    if (isObserver) {
        secao.style.display = 'none';
        return;
    }
    secao.style.display = 'block';

    // Colunas de pessoa primeiro, abas de "Concluído" por último — mesma
    // ordem do quadro, pra a lista não parecer embaralhada.
    const pessoas = [
        ...(state.people || []).filter(p => !p.isDone),
        ...(state.people || []).filter(p => p.isDone)
    ];

    selPessoa.innerHTML = pessoas.map(p =>
        `<option value="${escapeHtml(p.id)}" ${p.id === card.personId ? 'selected' : ''}>${escapeHtml(p.name)}${p.isDone ? ' (aba)' : ''}</option>`
    ).join('');

    const atual = card.status || 'todo';
    selRaia.innerHTML = RAIAS_PARA_MOVER.map(l =>
        `<option value="${l.key}" ${l.key === atual ? 'selected' : ''}>${l.label}</option>`
    ).join('');

    // Posições possíveis no destino: 1 até o total da raia (contando o
    // próprio post-it). Na raia atual vem marcada a posição de agora; numa
    // raia nova, a última (ele entra no fim da fila).
    const ajustaPosicao = () => {
        if (!selPosicao) return;
        const destinoRaia = selRaia.disabled ? 'done' : selRaia.value;
        const mesmaRaia = destinoMesmaRaia(card, selPessoa.value, destinoRaia);
        const outros = cardsDaRaiaEmOrdem(selPessoa.value, destinoRaia).filter(c => c.id !== card.id).length;
        const total = outros + 1;
        const marcada = mesmaRaia ? posicaoNaRaia(card) : total;
        let opcoes = '';
        for (let i = 1; i <= total; i++) {
            opcoes += `<option value="${i}" ${i === marcada ? 'selected' : ''}>${i}º${i === total && total > 1 ? ' (último)' : ''}</option>`;
        }
        selPosicao.innerHTML = opcoes;
    };

    // Aba de "Concluído" não tem raias — o seletor de raia não faz sentido
    const ajustaRaia = () => {
        const escolhida = pessoas.find(p => p.id === selPessoa.value);
        selRaia.disabled = !!(escolhida && escolhida.isDone);
        ajustaPosicao();
    };

    // Trocar a raia aplica na hora: mudar o status é o gesto mais comum aqui
    // dentro, e exigir um segundo clique no botão só pra isso é atrito à toa.
    // O botão continua existindo pra quem for TROCAR DE COLUNA — aí faz
    // sentido confirmar, porque muda de responsável.
    selRaia.onchange = () => {
        ajustaPosicao();
        if (selPessoa.value === card.personId) moverPeloPostItAberto();
    };

    // Trocar a posição dentro da mesma raia também aplica na hora
    if (selPosicao) {
        selPosicao.onchange = () => {
            const destinoRaia = selRaia.disabled ? 'done' : selRaia.value;
            if (destinoMesmaRaia(card, selPessoa.value, destinoRaia)) moverPeloPostItAberto();
        };
    }

    selPessoa.onchange = ajustaRaia;
    ajustaRaia();
}

// ==========================================
// DATAS OBRIGATÓRIAS NA RAIA "FAZENDO"
// ==========================================
// Pra tarefa entrar em "Fazendo" ela precisa de início e término. Qualquer
// pessoa pode preencher e alterar as datas.

// A coluna "Radar" guarda itens que ainda não são de ninguém: não pede data.
function ehColunaRadar(personId) {
    const pessoa = (state.people || []).find(p => p.id === personId);
    if (!pessoa || !pessoa.name) return false;
    return pessoa.name.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() === 'radar';
}

// Vai mudar de raia PARA "Fazendo" e falta alguma das duas datas?
// destinoPessoa: coluna de destino (se for o Radar, não exige).
function exigeDatasParaFazendo(card, destinoRaia, destinoPessoa) {
    if (ehColunaRadar(destinoPessoa || card.personId)) return false;
    if (destinoRaia !== 'todo') return false;
    if ((card.status || 'todo') === 'todo') return false; // já está lá: só reordena
    return !card.startDate || !card.dueDate;
}

// Pop-up pedindo início e término. Só segue (aoConfirmar) com as duas
// preenchidas e término não anterior ao início; cancelar deixa tudo como está.
function pedirDatasParaFazendo(card, aoConfirmar) {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.style.display = 'flex';
    modal.style.zIndex = '1100';
    modal.innerHTML = `
        <div class="modal-content" style="max-width:420px;">
            <h3><i class="fa-solid fa-calendar-days"></i> Datas para ir a "Fazendo"</h3>
            <p style="margin:8px 0 14px;">Informe o início e o término de <strong>${escapeHtml(card.title)}</strong>.</p>
            <div class="input-group">
                <label for="datasFazendoInicio">Data de Início</label>
                <input type="date" id="datasFazendoInicio" value="${card.startDate || ''}">
            </div>
            <div class="input-group">
                <label for="datasFazendoFim">Data de Término</label>
                <input type="date" id="datasFazendoFim" value="${card.dueDate || ''}">
            </div>
            <div class="confirm-actions">
                <button type="button" class="btn-secondary" data-datas-cancelar>Cancelar</button>
                <button type="button" class="btn-primary" data-datas-salvar>Salvar e mover</button>
            </div>
        </div>`;
    document.body.appendChild(modal);

    const fechar = () => modal.remove();
    modal.querySelector('[data-datas-cancelar]').addEventListener('click', fechar);
    modal.querySelector('[data-datas-salvar]').addEventListener('click', () => {
        const inicio = modal.querySelector('#datasFazendoInicio').value;
        const fim = modal.querySelector('#datasFazendoFim').value;
        if (!inicio || !fim) { showToast('Preencha a data de início e a de término.', 'error'); return; }
        if (fim < inicio) { showToast('O término não pode ser antes do início.', 'error'); return; }
        card.startDate = inicio;
        card.dueDate = fim;
        fechar();
        aoConfirmar();
    });
}

// O destino escolhido é a raia onde o post-it já está? Numa aba de
// "Concluído" a raia não importa (a aba inteira é uma lista só).
function destinoMesmaRaia(card, destinoPessoa, destinoRaia) {
    if (card.personId !== destinoPessoa) return false;
    const pessoa = (state.people || []).find(p => p.id === destinoPessoa);
    if (pessoa && pessoa.isDone) return true;
    return (card.status || 'todo') === destinoRaia;
}

function moverPeloPostItAberto() {
    const modal = document.getElementById('viewCardModal');
    const cardId = modal && modal.dataset.cardId;
    const card = (state.cards || []).find(c => c.id === cardId);
    if (!card || isObserver) return;

    const destinoPessoa = document.getElementById('viewMovePerson').value;
    const selRaia = document.getElementById('viewMoveLane');
    // Numa aba de "Concluído" o post-it não fica numa raia; guarda 'done' pra
    // ele não voltar pra "Fazendo" caso seja tirado da aba depois.
    const destinoRaia = selRaia.disabled ? 'done' : selRaia.value;
    const selPosicao = document.getElementById('viewMovePosition');
    const destinoPosicao = selPosicao && selPosicao.value ? parseInt(selPosicao.value, 10) : null;
    const mesmaRaia = destinoMesmaRaia(card, destinoPessoa, destinoRaia);

    if (mesmaRaia && (!destinoPosicao || destinoPosicao === posicaoNaRaia(card))) {
        showToast('A tarefa já está aí.');
        return;
    }

    // Entrar em "Fazendo" exige início e término; pede e refaz o movimento
    if (!mesmaRaia && exigeDatasParaFazendo(card, destinoRaia, destinoPessoa)) {
        pedirDatasParaFazendo(card, moverPeloPostItAberto);
        return;
    }

    // moveCard ANTES de mexer na posição — a posição é calculada dentro da
    // raia de destino, e ele que troca coluna/raia do post-it (ver drop()).
    if (!mesmaRaia) moveCard(cardId, destinoPessoa, destinoRaia);
    if (destinoPosicao) colocarNaPosicao(card, destinoPosicao);
    else if (!mesmaRaia) persistCard(card);

    const pessoa = (state.people || []).find(p => p.id === destinoPessoa);
    const nomeRaia = (RAIAS_PARA_MOVER.find(l => l.key === destinoRaia) || {}).label || '';
    const posicaoFinal = posicaoNaRaia(card);
    showToast(
        mesmaRaia
            ? `"${escapeHtml(card.title)}" agora é a ${posicaoFinal}ª da raia`
            : `"${escapeHtml(card.title)}" foi para ${escapeHtml(pessoa ? pessoa.name : 'outra coluna')}`
                + (selRaia.disabled ? '' : ` · ${nomeRaia}`) + ` · ${posicaoFinal}ª posição`,
        'success'
    );

    renderBoard();
    openViewModal(cardId); // reabre já mostrando a posição nova
}

function dragStart(e) {
    e.dataTransfer.setData('text/plain', e.target.id);
    const angle = (Math.random() > 0.5 ? 1 : -1) * (2 + Math.random());
    e.target.style.transform = `rotate(${angle.toFixed(2)}deg)`;
    e.target.classList.add('dragging');
    iniciarRolagemDeArrasto();
}

function dragEnd(e) {
    e.target.style.transform = '';
    e.target.classList.remove('dragging');
    pararRolagemDeArrasto();
}

function allowDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.classList.add('drag-over');
}

document.addEventListener('dragleave', (e) => {
    if (e.target.classList.contains('cards-container') || e.target.classList.contains('lane')) {
        e.target.classList.remove('drag-over');
    }
});

function drop(e) {
    e.preventDefault();
    e.stopPropagation();
    const container = e.currentTarget;
    container.classList.remove('drag-over');

    const cardId = e.dataTransfer.getData('text/plain');
    const raw = container.id.replace('cards_', '').replace('lanewrap_', '');
    let newPersonId = raw;
    let newStatus = null;

    if (raw.includes('__')) {
        const parts = raw.split('__');
        newPersonId = parts[0];
        newStatus = parts[1];
    }

    // Descobre entre quais post-its (já existentes nessa raia) o card foi
    // soltado, comparando a posição vertical do mouse com cada um deles.
    const siblings = [...container.querySelectorAll('.postit')].filter(el => el.id !== cardId);
    let insertBeforeCard = null;
    for (const el of siblings) {
        const rect = el.getBoundingClientRect();
        const middle = rect.top + rect.height / 2;
        if (e.clientY < middle) {
            insertBeforeCard = el.id;
            break;
        }
    }

    const card = state.cards.find(c => c.id === cardId);
    const concluirDrop = () => {
    if (card) {
        const laneCards = sortByPosition(
            state.cards.filter(c => c.id !== cardId && c.personId === newPersonId && !c.archived &&
                (newStatus ? (c.status || 'todo') === newStatus : true))
        );
        const insertIndex = insertBeforeCard ? laneCards.findIndex(c => c.id === insertBeforeCard) : laneCards.length;
        const prevCard = insertIndex > 0 ? laneCards[insertIndex - 1] : null;
        const nextCard = insertIndex < laneCards.length ? laneCards[insertIndex] : null;
        const prevPos = prevCard ? (typeof prevCard.position === 'number' ? prevCard.position : (prevCard.createdAt || 0)) : null;
        const nextPos = nextCard ? (typeof nextCard.position === 'number' ? nextCard.position : (nextCard.createdAt || 0)) : null;

        if (prevPos !== null && nextPos !== null) {
            card.position = (prevPos + nextPos) / 2;
        } else if (nextPos !== null) {
            card.position = nextPos - 1;
        } else if (prevPos !== null) {
            card.position = prevPos + 1;
        } else {
            card.position = Date.now();
        }
    }

    // moveCard() precisa rodar ANTES de persistCard() — ele atualiza
    // personId/status do card. Se persistCard() rodasse primeiro, ele
    // salvaria o card com o personId/status ANTIGO (a leitura do card pra
    // mandar pro servidor é feita na hora, antes do moveCard() atualizar),
    // criando uma corrida entre os dois salvamentos — dependendo de qual
    // resposta do servidor chegasse por último, o post-it podia "voltar"
    // pro lugar de onde foi tirado.
    moveCard(cardId, newPersonId, newStatus);
    if (card) persistCard(card);
    renderBoard();
    };

    // Entrar em "Fazendo" exige início e término: pede antes de mover
    if (card && exigeDatasParaFazendo(card, newStatus, newPersonId)) pedirDatasParaFazendo(card, concluirDrop);
    else concluirDrop();
}

function updateCardCounts() {
    document.querySelectorAll('#peopleGrid .column').forEach(col => {
        const personId = col.id.replace('col_', '');
        const laneContainers = col.querySelectorAll('.lane-container');

        if (laneContainers.length > 0) {
            let total = 0;
            laneContainers.forEach(container => {
                const count = container.children.length;
                total += count;
                const countSpan = document.getElementById(container.id.replace('cards_', 'count_'));
                if (countSpan) countSpan.textContent = count;
            });
            const totalSpan = document.getElementById(`count_${personId}`);
            if (totalSpan) totalSpan.textContent = total;
        } else {
            const container = col.querySelector('.cards-container');
            const countSpan = col.querySelector('.card-count');
            if (container && countSpan) {
                countSpan.textContent = container.children.length;
            }
        }
    });
}

function renderOnlineUsers(currentUser) {
    const list = document.getElementById('onlineUsersList');
    if (!list) return;

    const users = ((state.knownUsers && state.knownUsers.length > 0) ? state.knownUsers : [currentUser])
        .filter(u => u !== BOOTSTRAP_ADMIN_EMAIL || u === currentUser)
        // Só quem tem acesso de verdade ao quadro entra nas bolinhas.
        // Um filtro só resolve os dois casos porque o getMemberRole() devolve
        // "Observador" tanto pra quem foi cadastrado com esse papel quanto pra
        // quem nem está em state.members (o visitante que cai no
        // dashboard-only-mode) — os dois só visualizam, então nenhum dos dois
        // deve contar como gente conectada trabalhando no quadro.
        .filter(u => getMemberRole(u) !== 'Observador')
        // Perfis ocultos deste departamento (ver PERFIS_OCULTOS_NO_ONLINE).
        // Some pra todo mundo, inclusive pra própria pessoa — a lista é
        // montada no navegador de cada um a partir do mesmo state.knownUsers,
        // então não dá pra esconder só pros outros.
        .filter(u => !(PERFIS_OCULTOS_NO_ONLINE[CURRENT_DEPARTMENT] || []).includes(u));
    list.innerHTML = '';

    users.slice(0, 5).forEach(user => {
        const avatar = document.createElement('div');
        avatar.className = 'user-avatar';
        avatar.title = user === currentUser ? `${user} (você)` : user;
        avatar.innerHTML = `<img src="${getAvatarUrl(user, 40)}" alt="${escapeHtml(user)}" style="width:100%; height:100%; object-fit:cover; border-radius:inherit;">`;
        list.appendChild(avatar);
    });

    if (users.length > 5) {
        const more = document.createElement('div');
        more.className = 'user-avatar';
        more.title = `+${users.length - 5} outros`;
        more.textContent = `+${users.length - 5}`;
        list.appendChild(more);
    }
}

function renderUsersList() {
    const list = document.getElementById('usersList');
    const users = (state.knownUsers && state.knownUsers.length > 0 ? state.knownUsers : [currentUserName])
        .filter(u => u !== BOOTSTRAP_ADMIN_EMAIL || u === currentUserName);
    const isAdmin = getMemberRole(currentUserName) === 'Admin';

    list.innerHTML = '';
    users.forEach(user => {
        const role = getMemberRole(user);
        const displayName = deriveNameFromEmail(user);
        const row = document.createElement('div');
        row.className = 'member-row';
        row.innerHTML = `
            <span class="member-row-name user-list-identity">
                <span class="user-avatar user-list-avatar-wrap" title="Editar foto">
                    <img src="${getAvatarUrl(user, 40)}" alt="${escapeHtml(user)}" class="user-list-avatar-img">
                    <span class="user-list-avatar-edit"><i class="fa-solid fa-pen"></i></span>
                    <input type="file" accept="image/*" class="user-avatar-file-input" style="display:none;">
                </span>
                <span class="user-list-text">
                    <span class="user-list-name">${escapeHtml(displayName)}${user === currentUserName ? ' (você)' : ''}</span>
                    <span class="user-list-email">${escapeHtml(user)}</span>
                </span>
            </span>
            <div class="member-row-actions">
                <span class="tag tag-priority-media" style="text-transform:none;">${escapeHtml(role)}</span>
                ${isAdmin ? `<button type="button" class="remove-row-btn" title="Excluir pessoa">&times;</button>` : ''}
            </div>
        `;

        const avatarWrap = row.querySelector('.user-list-avatar-wrap');
        const fileInput = row.querySelector('.user-avatar-file-input');
        avatarWrap.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', async () => {
            const file = fileInput.files[0];
            if (!file) return;
            const dataUrl = await processSingleFile(file);
            setCustomAvatar(user, dataUrl);
            showToast('Foto de perfil atualizada em todos os lugares!', 'success');
        });

        if (isAdmin) {
            const removeBtn = row.querySelector('.remove-row-btn');
            removeBtn.addEventListener('click', () => {
                showConfirm(`Excluir "${displayName}" (${user}) deste quadro? A pessoa perde o acesso imediatamente.`, () => {
                    state.knownUsers = state.knownUsers.filter(u => u !== user);
                    delete state.members[user];
                    delete state.customAvatars[user];
                    authCall('remove', { emails: [user] });
                    saveState();
                    logAudit(`Excluiu a pessoa "${user}" do quadro`);
                    renderUsersList();
                    renderOnlineUsers(currentUserName);
                    showToast(`${displayName} foi removido(a) do quadro.`, 'success');
                });
            });
        }

        list.appendChild(row);
    });
}
