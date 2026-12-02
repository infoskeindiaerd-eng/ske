<?php
/**
 * SKE India - PHP Endpoint: /php-backend/views.php
 * -------------------------------------------------------------
 * Total Website Visitors & Views Counter for cPanel / Apache.
 * - Dynamic retrieval and permanent database persistence.
 * - 24-hour deduplication per unique visitor.
 * - Automated bot / crawler detection.
 * - Stores persistently in data/visitor_stats.json.
 * -------------------------------------------------------------
 */

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Accept');
header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

$BASE_VIEWS = 18450;
$DATA_DIR = __DIR__ . '/../data';
$STATS_FILE = $DATA_DIR . '/visitor_stats.json';

// Bot Detection
$ua = isset($_SERVER['HTTP_USER_AGENT']) ? $_SERVER['HTTP_USER_AGENT'] : '';
$botRegex = '/bot|crawler|spider|googlebot|bingbot|yandex|baidu|duckduckbot|slurp|facebookexternalhit|whatsapp|telegrambot|twitterbot|linkedinbot|discordbot|applebot|headless|curl|wget|python/i';
$isBot = empty($ua) || preg_match($botRegex, $ua);

// Get Client IP
$clientIp = '';
if (!empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
    $parts = explode(',', $_SERVER['HTTP_X_FORWARDED_FOR']);
    $clientIp = trim($parts[0]);
} elseif (!empty($_SERVER['REMOTE_ADDR'])) {
    $clientIp = $_SERVER['REMOTE_ADDR'];
}

// Request Data
$method = $_SERVER['REQUEST_METHOD'];
$postData = [];
if ($method === 'POST') {
    $rawInput = file_get_contents('php://input');
    $postData = json_decode($rawInput, true) ?: $_POST;
}
$action = isset($postData['action']) ? strtolower($postData['action']) : (isset($_GET['action']) ? strtolower($_GET['action']) : ($method === 'GET' ? 'get' : 'increment'));
$visitorId = isset($postData['visitorId']) ? $postData['visitorId'] : (isset($_GET['visitorId']) ? $_GET['visitorId'] : '');

$visitorHash = hash('sha256', $visitorId . '|' . $clientIp . '|' . $ua);
$todayStr = date('Y-m-d');

// Read current stats
if (!is_dir($DATA_DIR)) {
    @mkdir($DATA_DIR, 0755, true);
}

$stats = [
    'total_views' => $BASE_VIEWS,
    'unique_visitors' => 0,
    'today_views' => 0,
    'last_updated' => date('c'),
    'current_date' => $todayStr,
    'daily_hashes' => []
];

if (file_exists($STATS_FILE)) {
    $content = file_get_contents($STATS_FILE);
    $decoded = json_decode($content, true);
    if (is_array($decoded)) {
        $stats = array_merge($stats, $decoded);
        if (!isset($stats['total_views']) || $stats['total_views'] < $BASE_VIEWS) {
            $stats['total_views'] = $BASE_VIEWS;
        }
        if ($stats['current_date'] !== $todayStr) {
            $stats['current_date'] = $todayStr;
            $stats['today_views'] = 0;
            $stats['daily_hashes'] = [];
        }
    }
}

if ($action === 'get' || $isBot) {
    echo json_encode([
        'success' => true,
        'totalViews' => (int)$stats['total_views'],
        'uniqueVisitors' => (int)$stats['unique_visitors'],
        'todayViews' => (int)$stats['today_views'],
        'isNewVisit' => false,
        'bot' => (bool)$isBot,
        'source' => 'local_database'
    ]);
    exit;
}

// Increment with deduplication
$dailyHashes = isset($stats['daily_hashes']) && is_array($stats['daily_hashes']) ? $stats['daily_hashes'] : [];
$alreadyVisitedToday = in_array($visitorHash, $dailyHashes, true);

if (!$alreadyVisitedToday) {
    $stats['total_views'] = ((int)$stats['total_views']) + 1;
    $stats['unique_visitors'] = ((int)$stats['unique_visitors']) + 1;
    $stats['today_views'] = ((int)$stats['today_views']) + 1;
    $dailyHashes[] = $visitorHash;
    if (count($dailyHashes) > 10000) {
        $dailyHashes = array_slice($dailyHashes, -5000);
    }
    $stats['daily_hashes'] = $dailyHashes;
    $stats['last_updated'] = date('c');

    $tmp = $STATS_FILE . '.' . uniqid('tmp_', true);
    if (file_put_contents($tmp, json_encode($stats, JSON_PRETTY_PRINT)) !== false) {
        rename($tmp, $STATS_FILE);
    } else {
        file_put_contents($STATS_FILE, json_encode($stats, JSON_PRETTY_PRINT));
    }

    echo json_encode([
        'success' => true,
        'totalViews' => (int)$stats['total_views'],
        'uniqueVisitors' => (int)$stats['unique_visitors'],
        'todayViews' => (int)$stats['today_views'],
        'isNewVisit' => true,
        'source' => 'local_database'
    ]);
} else {
    echo json_encode([
        'success' => true,
        'totalViews' => (int)$stats['total_views'],
        'uniqueVisitors' => (int)$stats['unique_visitors'],
        'todayViews' => (int)$stats['today_views'],
        'isNewVisit' => false,
        'source' => 'local_database'
    ]);
}
