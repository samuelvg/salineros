<?php
declare(strict_types=1);
require_once __DIR__ . '/../songs/bootstrap.php';
allow_cors();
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
  } else { // sqlite y otros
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

  $event_key = trim((string)($_GET['event_key'] ?? ''));
  if ($event_key === '') {
    json_response(['error'=>'Falta event_key'], 400);
  }

  $stmt = $db->prepare('SELECT event_key,title,event_date,items,published,updated_at,updated_by FROM tbl_setlists WHERE event_key = :k LIMIT 1');
  $stmt->execute([':k'=>$event_key]);
  $row = $stmt->fetch(PDO::FETCH_ASSOC);

  if (!$row) {
    json_response(['exists'=>false, 'setlist'=>null]);
  }

  try {
    $row['items'] = $row['items'] ? json_decode($row['items'], true, 512, JSON_THROW_ON_ERROR) : [];
  } catch (Throwable $e) {
    $row['items'] = [];
  }

  json_response(['exists'=>true, 'setlist'=>$row]);
} catch (Throwable $e) {
  http_response_code(500);
  json_response(['error'=>'server_error', 'message'=>$e->getMessage()]);
}
