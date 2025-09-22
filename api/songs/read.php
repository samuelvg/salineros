<?php
// api/songs/read.php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

// Reutiliza el bootstrap común (PDO, CORS, utilidades)
require_once __DIR__ . '/bootstrap.php';

try {
    // CORS / seguridad básica (alineado con el resto de endpoints)
    allow_cors();

    // Autenticación: lectura pública (no requiere admin)
    // Si en tu política necesitas limitar, aquí podrías exigir clave o sesión.

    // Validar parámetro id
    $id = isset($_GET['id']) ? trim($_GET['id']) : '';
    if ($id === '' || !ctype_digit($id)) {
        http_response_code(400);
        echo json_encode([
            'ok' => false,
            'error' => 'Parámetro "id" inválido o ausente.'
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    $pdo = db(); // del bootstrap

    $stmt = $pdo->prepare('
        SELECT id, titulo, letra, acordes, melodia, audios, etiquetas, created_at, updated_at
        FROM tbl_canciones
        WHERE id = :id
        LIMIT 1
    ');
    $stmt->bindValue(':id', (int)$id, PDO::PARAM_INT);
    $stmt->execute();

    $row = $stmt->fetch(PDO::FETCH_ASSOC);

    if (!$row) {
        http_response_code(404);
        echo json_encode([
            'ok' => false,
            'error' => 'Canción no encontrada.'
        ], JSON_UNESCAPED_UNICODE);
        exit;
    }

    // Si usas conversión a array de tags en otras respuestas, puedes normalizar aquí:
    // $row['tags'] = etiquetas_csv_a_array($row['etiquetas'] ?? '');

    echo json_encode([
        'ok'   => true,
        'data' => $row,
    ], JSON_UNESCAPED_UNICODE);

} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode([
        'ok' => false,
        'error' => 'Error interno del servidor.',
        'detail' => getenv('APP_DEBUG') ? $e->getMessage() : null
    ], JSON_UNESCAPED_UNICODE);
}
