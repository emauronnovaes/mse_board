<?php
// ==========================================
// MSE Board — POST: cria ou atualiza um post-it inteiro
//
// Esta versão descobre sozinha quais colunas existem de verdade na tabela
// `cards` antes de montar a query (usando SHOW COLUMNS). Isso evita o erro
// "Unknown column" quando o banco tem uma estrutura diferente da esperada
// (por exemplo, depois que "Obra/Projeto" e "Horas Estimadas/Trabalhadas"
// foram removidos e substituídos por "start_date"/"observacao").
//
// Também devolve a mensagem de erro real em caso de falha, em vez de uma
// tela em branco (erro 500 sem corpo) — facilita muito o diagnóstico.
// ==========================================

require_once __DIR__ . '/../config.php';
require_once __DIR__ . '/../card_moves_helper.php';

header('Access-Control-Allow-Origin: ' . ALLOWED_ORIGIN);
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-API-Key, X-Session-Token');
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') exit;
$emailDaSessao = requireSession();

$raw = file_get_contents('php://input');

$c = json_decode($raw, true);

if (!$c || empty($c['id']) || empty($c['personId'])) {
    http_response_code(400);
    echo json_encode(['error' => 'Dados do post-it incompletos (precisa de id e personId).']);
    exit;
}

// IDs só com letras, números, _ e - : eles vão parar dentro de onclick="..."
// na tela, e um id com aspas viraria código rodando no navegador de todos.
if (!preg_match('/^[A-Za-z0-9_-]{1,100}$/', (string) $c['id']) || !preg_match('/^[A-Za-z0-9_-]{1,100}$/', (string) $c['personId'])) {
    http_response_code(400);
    echo json_encode(['error' => 'ID inválido.']);
    exit;
}

try {
    $pdo = getDbConnection();
    $dept = getCurrentDepartment();
    ensureCardMovesTable($pdo);

    // Descobre dinamicamente quais colunas existem de verdade na tabela `cards`
    // hoje. Assim, se o banco de produção tiver colunas diferentes das que o
    // código espera (renomeadas, removidas, adicionadas), a gente só usa as
    // que realmente existem, em vez de travar com "Unknown column".
    $existingColumns = array_column(
        $pdo->query("SHOW COLUMNS FROM cards")->fetchAll(PDO::FETCH_ASSOC),
        'Field'
    );

    // Colunas novas (rascunho de e-mail e aba de Reuniões). Se o banco ainda
    // não tem, cria agora — o ALTER faz commit implícito, por isso vem antes
    // de qualquer transação. Sem a coluna, o campo só deixa de ser gravado.
    $colunasNovas = [
        'email_draft'    => 'TEXT NULL',
        'reuniao'        => 'TINYINT(1) NOT NULL DEFAULT 0',
        'reuniao_status' => 'VARCHAR(20) NULL',
        'reuniao_num'    => 'INT NULL',
        'departamentos'  => 'TEXT NULL'
    ];
    foreach ($colunasNovas as $nomeCol => $definicao) {
        if (!in_array($nomeCol, $existingColumns, true)) {
            try {
                $pdo->exec("ALTER TABLE cards ADD COLUMN $nomeCol $definicao");
                $existingColumns[] = $nomeCol;
            } catch (Throwable $e) { /* segue sem a coluna */ }
        }
    }

    // Candidatos: nome_da_coluna => valor a gravar. Cobre tanto os campos
    // antigos (project/estimated_hours/worked_hours) quanto os novos
    // (start_date/observacao) — só entra na query o que existir de verdade.
    $candidates = [
        'person_id'       => $c['personId'],
        'title'           => $c['title'],
        'color'           => $c['color'] ?? 'yellow',
        'priority'        => $c['priority'] ?? 'media',
        'due_date'        => $c['dueDate'] ?? null,
        'start_date'      => $c['startDate'] ?? null,
        'observacao'      => $c['observacao'] ?? '',
        'resumo'          => $c['resumo'] ?? '',
        'manual_progress' => array_key_exists('manualProgress', $c) ? $c['manualProgress'] : null,
        'hidden_from_dashboard' => !empty($c['hiddenFromDashboard']) ? 1 : 0,
        'position'        => array_key_exists('position', $c) ? $c['position'] : null,
        'estimated_hours' => $c['estimatedHours'] ?? null,
        'worked_hours'    => $c['workedHours'] ?? null,
        'project'         => $c['project'] ?? null,
        'author'          => $c['author'] ?? null,
        'status'          => $c['status'] ?? 'todo',
        'sticker_id'      => $c['stickerId'] ?? null,
        'cover_image'     => $c['coverImage'] ?? null,
        'starred'         => !empty($c['starred']) ? 1 : 0,
        'archived'        => !empty($c['archived']) ? 1 : 0,
        'checklist'       => json_encode($c['checklist'] ?? []),
        'attachments'     => json_encode($c['attachments'] ?? []),
        'comments'        => json_encode($c['comments'] ?? []),
        'assignees'       => json_encode($c['assignees'] ?? []),
        'label_ids'       => json_encode($c['labelIds'] ?? []),
        'custom_values'   => json_encode($c['customValues'] ?? (object)[]),
        'email_draft'     => !empty($c['emailDraft']) ? json_encode($c['emailDraft'], JSON_UNESCAPED_UNICODE) : null,
        'departamentos'   => json_encode($c['departamentos'] ?? [], JSON_UNESCAPED_UNICODE),
        'reuniao'         => !empty($c['reuniao']) ? 1 : 0,
        'reuniao_status'  => $c['reuniaoStatus'] ?? null,
        'reuniao_num'     => isset($c['reuniaoNum']) ? (int) $c['reuniaoNum'] : null,
        'created_at'      => $c['createdAt'] ?? round(microtime(true) * 1000),
        'completed_at'    => $c['completedAt'] ?? null
    ];

    // id e department sempre entram (department nunca é atualizado depois de
    // criado — um post-it não muda de departamento); os demais só se
    // existirem na tabela.
    $fields = ['id' => $c['id'], 'department' => $dept];
    foreach ($candidates as $column => $value) {
        if (in_array($column, $existingColumns, true)) {
            $fields[$column] = $value;
        }
    }

    $columnNames = array_keys($fields);
    $placeholders = array_map(function ($col) {
        return ':' . $col;
    }, $columnNames);

    $updateColumns = array_filter($columnNames, function ($col) {
        return $col !== 'id' && $col !== 'department';
    });
    $updateParts = array_map(function ($col) {
        return "$col = VALUES($col)";
    }, $updateColumns);

    $sql = "INSERT INTO cards (" . implode(', ', $columnNames) . ")
            VALUES (" . implode(', ', $placeholders) . ")
            ON DUPLICATE KEY UPDATE " . implode(', ', $updateParts);

    // Mudanças de raia também chegam por aqui (ex: automação de checklist
    // 100%, troca de status pelo modal) — então compara com a posição de
    // antes e grava no log se mudou.
    $pdo->beginTransaction();
    $before = lockCardPosition($pdo, $c['id'], $dept);

    // O navegador manda junto onde o post-it estava quando ele carregou
    // (posicaoBase). Coluna/raia iguais a essa base = esta tela NÃO moveu o
    // post-it, então vale o que está no banco. Sem isso, quem estava com o
    // post-it aberto (ou a tela parada) e salvava qualquer coisa desfazia a
    // movimentação de outra pessoa — ex.: o card voltava de "Aprovados" pra
    // "A Fazer" sozinho.
    $base = (isset($c['posicaoBase']) && is_array($c['posicaoBase'])) ? $c['posicaoBase'] : null;
    if ($before && $base) {
        if (isset($fields['person_id']) && (string) $c['personId'] === (string) ($base['personId'] ?? '')) {
            $fields['person_id'] = $before['person_id'];
        }
        $statusBase = ($base['status'] ?? '') ?: 'todo';
        if (array_key_exists('status', $fields) && (($c['status'] ?? '') ?: 'todo') === $statusBase) {
            $fields['status'] = $before['status'];
            if (array_key_exists('completed_at', $fields)) {
                $st = $pdo->prepare("SELECT completed_at FROM cards WHERE id = :id AND department = :dept");
                $st->execute(['id' => $c['id'], 'dept' => $dept]);
                $fields['completed_at'] = $st->fetchColumn();
            }
        }
    }

    // Programação: data de início/término que já está gravada só um Admin do
    // quadro altera. Quem não é Admin pode preencher a que estiver vazia, mas
    // não troca a que já existe — a tela já travava isso, agora o servidor
    // confere também (tela desatualizada ou navegador mexido não passam).
    if ($before && $dept === 'programacao' && papelNoQuadro($pdo, $dept, $emailDaSessao) !== 'Admin') {
        $st = $pdo->prepare("SELECT * FROM cards WHERE id = :id AND department = :dept");
        $st->execute(['id' => $c['id'], 'dept' => $dept]);
        $atual = $st->fetch(PDO::FETCH_ASSOC) ?: [];
        foreach (['due_date', 'start_date'] as $col) {
            $valor = $atual[$col] ?? null;
            if (array_key_exists($col, $fields) && $valor !== null && $valor !== '' && $valor !== '0000-00-00') {
                $fields[$col] = $valor;
            }
        }
    }

    $stmt = $pdo->prepare($sql);
    $stmt->execute($fields);

    logCardMoveIfChanged($pdo, $c['id'], $dept, $before, $fields['person_id'] ?? $c['personId'], $fields['status'] ?? ($c['status'] ?? 'todo'), $c['movedBy'] ?? null);
    $pdo->commit();

    echo json_encode(['success' => true]);
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    http_response_code(500);
    echo json_encode([
        'error' => 'Falha ao salvar o post-it.',
        'details' => $e->getMessage()
    ]);
}
