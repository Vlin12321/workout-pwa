// Firebase 網頁設定（專案 workout-pwa-45b12，2026-12-22 建立）。
// 這段設計上可以公開（apiKey 只識別專案，不是授權）；資料靠 Firestore 安全規則保護：只有自己的匿名帳號讀寫得到。
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBZ9-sis5AJYQyXL6rYdUKkPpqrFq3DYjU',
  authDomain: 'workout-pwa-45b12.firebaseapp.com',
  projectId: 'workout-pwa-45b12',
  storageBucket: 'workout-pwa-45b12.firebasestorage.app',
  messagingSenderId: '445946163554',
  appId: '1:445946163554:web:cf57fa77d27f438a503c3b',
};
