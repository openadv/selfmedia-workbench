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
  video_url TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  transcript TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  public_stats TEXT NOT NULL DEFAULT '{}',
  account_id TEXT NOT NULL DEFAULT '',
  video_play_url TEXT NOT NULL DEFAULT '',
  duration INTEGER,
  teardown_json TEXT,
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
  deep_json TEXT,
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

CREATE TABLE IF NOT EXISTS hotlist_cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotlist_items (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  rank INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  hot TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT '',
  is_news INTEGER NOT NULL DEFAULT 0,
  verdict TEXT NOT NULL DEFAULT 'unscreened',
  evidence TEXT NOT NULL DEFAULT '',
  judgement TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  screened_at TEXT,
  batch_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'dialogue',
  category TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pooled',
  evidence TEXT NOT NULL DEFAULT '',
  judgement TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  hot_id TEXT NOT NULL DEFAULT '',
  project_id TEXT NOT NULL DEFAULT '',
  angle TEXT NOT NULL DEFAULT '',
  script TEXT NOT NULL DEFAULT '',
  review TEXT NOT NULL DEFAULT '',
  cover_texts TEXT NOT NULL DEFAULT '[]',
  draft_status TEXT NOT NULL DEFAULT 'pending',
  draft_error TEXT NOT NULL DEFAULT '',
  draft_at TEXT,
  cover_template TEXT NOT NULL DEFAULT 'bold',
  cover_ratio TEXT NOT NULL DEFAULT '3:4',
  confirmed INTEGER NOT NULL DEFAULT 0,
  revision_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 纠偏记忆：用户每次对话纠偏 / 局部改句 / 改封面文字都沉淀在这里，
-- 下次 AI 出题、定方向、写稿、做封面时自动带上，不重复犯同样的偏差
CREATE TABLE IF NOT EXISTS preferences (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'voice',
  rule TEXT NOT NULL,
  replacement TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshots_content ON snapshots(content_id, filled_at);
CREATE INDEX IF NOT EXISTS idx_snapshots_platform_window ON snapshots(platform, window, filled_at);
CREATE INDEX IF NOT EXISTS idx_contents_platform_publish ON contents(platform, publish_at);
CREATE INDEX IF NOT EXISTS idx_diagnoses_content ON diagnoses(content_id, created_at);

-- 绑定的账号（免登录抓作品列表用）：填主页链接或 sec_uid，按账号发布节奏定时/按需刷新
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL DEFAULT 'douyin',
  nickname TEXT NOT NULL DEFAULT '',
  home_url TEXT NOT NULL DEFAULT '',
  sec_uid TEXT NOT NULL DEFAULT '',
  fetch_limit INTEGER NOT NULL DEFAULT 30,
  keywords TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'mine',
  meta TEXT NOT NULL DEFAULT '{}',
  last_fetched_at TEXT,
  last_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_accounts_platform ON accounts(platform, updated_at);

-- 全自动流水线运行记录：机器硬规则 + AI 审稿，打回意见沉淀为偏好记忆
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  stage TEXT NOT NULL DEFAULT 'gather',
  round INTEGER NOT NULL DEFAULT 1,
  feedback TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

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
