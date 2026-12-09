/*
 * CẤU HÌNH FIREBASE DUY NHẤT CỦA TOÀN BỘ WEB.
 * Muốn chuyển sang Firebase project khác (ví dụ boss-tracker-v2) chỉ cần sửa file này.
 * Lấy giá trị tại: Firebase Console > Project settings > General > Your apps > Web app > SDK setup (Config).
 * Các giá trị này là cấu hình công khai của web app, không phải mật khẩu; quyền truy cập do Rules quyết định.
 */
window.BT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyD78MgA3rKInTGyAzFW7kmuq-xJENbnqSA",
  authDomain: "boss-tracker-893f8.firebaseapp.com",
  databaseURL: "https://boss-tracker-893f8-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "boss-tracker-893f8",
  storageBucket: "boss-tracker-893f8.firebasestorage.app",
  messagingSenderId: "279598212615",
  appId: "1:279598212615:web:d2cf2347c697425f77eca2"
};
