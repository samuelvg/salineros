<?php
declare(strict_types=1);
require_once __DIR__ . '/../songs/bootstrap.php';
allow_cors();
require_admin_or_key();
header('Content-Type: application/json; charset=utf-8');

function ensure_setlists_table(PDO $db): void {
  $driver = $db->getAttribute(PDO::ATTR_DRIVER_NAME);
  if ($driver === 'mysql') {
    $sql = "CREATE TABLE IF NOT EXISTS tbl_setlists (
      id INT AUTO_INCREMENT PRIMARY KEY,
      event_key VARCHAR(255) UNIQUE,
      title VARCHAR(255),
      event_date VARCHAR(64),
      items LONGTEXT,
      published TINYINT(1) DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      updated_by VARCHAR(255)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";
  } else {
    $sql = "CREATE TABLE IF NOT EXISTS tbl_setlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_key TEXT UNIQUE,
      title TEXT,
      event_date TEXT,
      items TEXT,
      published INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now')),
      updated_by TEXT
    )";
  }
  $db->exec($sql);
}

try {
  $db = db();
  ensure_setlists_table($db);

  $raw = file_get_contents('php://input');
  $payload = json_decode($raw, true);
  if (!is_array($payload)) json_response(['error'=>'JSON inválido'], 400);

  $event_key = trim((string)($payload['event_key'] ?? ''));
  $title = trim((string)($payload['title'] ?? ''));
  $event_date = trim((string)($payload['event_date'] ?? ''));
  $items = $payload['items'] ?? [];
  $published = !empty($payload['published']) ? 1 : 0;
  $updated_by = is_admin_session() ? 'admin' : 'api';

  if ($event_key === '') json_response(['error'=>'Falta event_key'], 400);

  $items_json = json_encode(array_values($items), JSON_UNESCAPED_UNICODE);

  $sql = 'INSERT INTO tbl_setlists (event_key,title,event_date,items,published,updated_at,updated_by)
          VALUES (:k,:t,:d,:i,:p, ' . ( $db->getAttribute(PDO::ATTR_DRIVER_NAME)==='mysql' ? 'CURRENT_TIMESTAMP' : 'datetime("now")' ) . ', :u)
          ON CONFLICT(event_key) DO UPDATE SET title=:t, event_date=:d, items=:i, published=:p, updated_at=' . ( $db->getAttribute(PDO::ATTR_DRIVER_NAME)==='mysql' ? 'CURRENT_TIMESTAMP' : 'datetime("now")' ) . ', updated_by=:u';

  // Para MySQL no existe ON CONFLICT: usar INSERT ... ON DUPLICATE KEY UPDATE
  if ($db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql') {
    $sql = 'INSERT INTO tbl_setlists (event_key,title,event_date,items,published,updated_at,updated_by)
            VALUES (:k,:t,:d,:i,:p, CURRENT_TIMESTAMP, :u)
            ON DUPLICATE KEY UPDATE title=:t, event_date=:d, items=:i, published=:p, updated_at=CURRENT_TIMESTAMP, updated_by=:u';
  }

  $stmt = $db->prepare($sql);
  $stmt->execute([
    ':k'=>$event_key, ':t'=>$title, ':d'=>$event_date, ':i'=>$items_json, ':p'=>$published, ':u'=>$updated_by
  ]);

  json_response(['ok'=>true]);
} catch (Throwable $e) {
  http_response_code(500);
  json_response(['error'=>'server_error', 'message'=>$e->getMessage()]);
}
