export const CONFIG = {
  BLOG_ID: '4878745251373580078',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_MODEL: 'gemini-3.5-flash-lite',
  GEMINI_FALLBACK_MODELS: ['gemini-3.8-flash', 'gemini-3.5-flash'],
  MAX_POSTS_PER_RUN: 1,
  LOOKBACK_HOURS: 6,
  // YouTube Uploads Playlist IDs (UU + channel ID without UC)
  YOUTUBE_PLAYLISTS: [
    { name: 'Aaj Tak', playlistId: 'UUt4t-jeY85JegMlZ-E5UWtA' },
    { name: 'India TV', playlistId: 'UUttspZesZIDEwwpVIgoZtWQ' },
    { name: 'ABP News', playlistId: 'UUmphdqZNmqL72WJ2uyiNw5w' },
    { name: 'Zee News', playlistId: 'UUciva60c6E0d8wT-iL8a_9w' }
  ],
  GOOGLE_NEWS_RSS: 'https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi',
  ADSENSE_CLIENT: 'ca-pub-XXXXXXXXXXXXXXXX',
  ADSENSE_SLOT: 'XXXXXXXXXX',
  ALLOWED_REGION_LABELS: ['Dhanbad', 'Jharkhand', 'UP', 'Bihar', 'National', 'International'],
  CREDENTIALS_PATH: './credentials.json',
  TOKEN_PATH: './token.json',
  PUBLISHED_LOG_PATH: './published_log.json'
};
