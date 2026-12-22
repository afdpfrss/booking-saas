export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  DEMO_MODE?: string;
  DEMO_BOOKINGS_PER_IP_PER_DAY?: string;
  DEMO_BOOKINGS_TOTAL_PER_DAY?: string;
  DEMO_LOGIN_PER_IP_PER_DAY?: string;
  DEMO_LOOKUP_PER_IP_PER_DAY?: string;
  /** デモのデータを手動で初期化するときの合言葉(wrangler secret。リポジトリには入れない) */
  DEMO_RESET_TOKEN?: string;
}
