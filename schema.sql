CREATE TABLE IF NOT EXISTS platforms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  fields_json TEXT NOT NULL DEFAULT '[]',
  followers INTEGER NOT NULL DEFAULT 0,
  total_likes INTEGER NOT NULL DEFAULT 0,
  overview_updated_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  platform TEXT NOT NULL,
  publish_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (platform) REFERENCES platforms(id)
);

CREATE TABLE IF NOT EXISTS snapshots (
  id TEXT PRIMARY KEY,
  content_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  filled_at TEXT NOT NULL,
  data_age_minutes INTEGER NOT NULL,
  window TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (content_id) REFERENCES contents(id)
);

CREATE TABLE IF NOT EXISTS diagnoses (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL,
  content_id TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'life',
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'dialogue',
  stage TEXT NOT NULL DEFAULT 'topic',
  topic TEXT NOT NULL DEFAULT '',
  angle TEXT NOT NULL DEFAULT '',
  script TEXT NOT NULL DEFAULT '',
  review TEXT NOT NULL DEFAULT '',
  cover_texts TEXT NOT NULL DEFAULT '[]',
  cover_template TEXT NOT NULL DEFAULT 'bold',
  cover_ratio TEXT NOT NULL DEFAULT '3:4',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profile (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshots_content ON snapshots(content_id, filled_at);
CREATE INDEX IF NOT EXISTS idx_snapshots_platform_window ON snapshots(platform, window, filled_at);
CREATE INDEX IF NOT EXISTS idx_contents_platform_publish ON contents(platform, publish_at);
CREATE INDEX IF NOT EXISTS idx_diagnoses_content ON diagnoses(content_id, created_at);

INSERT OR IGNORE INTO platforms (id, name, fields_json, updated_at) VALUES
('douyin', '抖音',
 '[{"key":"views","label":"播放量","type":"int"},{"key":"likes","label":"点赞","type":"int"},{"key":"favorites","label":"收藏","type":"int"},{"key":"comments","label":"评论","type":"int"},{"key":"bounce2s","label":"2s 跳出率","type":"pct"},{"key":"finish5s","label":"5s 完播率","type":"pct"},{"key":"completion","label":"完播率","type":"pct"},{"key":"avg_duration","label":"平均播放时长","type":"sec"},{"key":"economic_views_ratio","label":"经济播放占比","type":"pct"},{"key":"followers_gained","label":"吸粉量","type":"int"}]',
 '2026-12-24T00:00:00.000Z'),
('xiaohongshu', '小红书',
 '[{"key":"views","label":"浏览量","type":"int"},{"key":"likes","label":"点赞","type":"int"},{"key":"favorites","label":"收藏","type":"int"},{"key":"comments","label":"评论","type":"int"}]',
 '2026-12-24T00:00:00.000Z'),
('toutiao', '今日头条',
 '[{"key":"views","label":"展现/播放量","type":"int"},{"key":"likes","label":"点赞","type":"int"},{"key":"favorites","label":"收藏","type":"int"},{"key":"comments","label":"评论","type":"int"},{"key":"completion","label":"完播率","type":"pct"}]',
 '2026-12-24T00:00:00.000Z'),
('bilibili', '哔哩哔哩',
 '[{"key":"views","label":"播放量","type":"int"},{"key":"likes","label":"点赞","type":"int"},{"key":"favorites","label":"收藏","type":"int"},{"key":"comments","label":"评论","type":"int"},{"key":"completion","label":"完播率","type":"pct"}]',
 '2026-12-24T00:00:00.000Z'),
('shipinhao', '视频号',
 '[{"key":"views","label":"播放量","type":"int"},{"key":"likes","label":"点赞","type":"int"},{"key":"favorites","label":"收藏","type":"int"},{"key":"comments","label":"评论","type":"int"},{"key":"completion","label":"完播率","type":"pct"}]',
 '2026-12-24T00:00:00.000Z');

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
('diagnose_config', '{"minBaselineSamples":3,"motherCompletionMultiplier":1.5,"bounce2sHighPct":35,"finish5sLowPct":40,"warmupWindows":{"0-2h":120,"2-24h":1440}}', '2026-12-24T00:00:00.000Z');
