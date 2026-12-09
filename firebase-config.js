/*
 * CẤU HÌNH FIREBASE DUY NHẤT CỦA TOÀN BỘ WEB.
 * Muốn chuyển sang Firebase project khác (ví dụ boss-tracker-v2) chỉ cần sửa file này.
 * Lấy giá trị tại: Firebase Console > Project settings > General > Your apps > Web app > SDK setup (Config).
 * Các giá trị này là cấu hình công khai của web app, không phải mật khẩu; quyền truy cập do Rules quyết định.
 */
window.BT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCjnE-pTZymLmDafzfBwMOZu9lG8VYFNJA",
  authDomain: "boss-tracker-v2.firebaseapp.com",
  databaseURL: "https://boss-tracker-v2-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "boss-tracker-v2",
  storageBucket: "boss-tracker-v2.firebasestorage.app",
  messagingSenderId: "765872513495",
  appId: "1:765872513495:web:11f900233496c675932b92"
};
