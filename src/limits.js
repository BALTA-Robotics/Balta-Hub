// Sitenin kendi sınırları. Cloudflare'in ücretsiz sınırlarının bilerek çok altında.
// Uygulamaların en yeni sürümü; eskisini açanlara güncelleme uyarısı çıkar.
export const APP_VERSION = 3;

export const LIMITS = {
  requestsPerDay: 10_000,        // Cloudflare: 100.000
  rowsReadPerDay: 1_000_000,     // Cloudflare: 5.000.000
  rowsWrittenPerDay: 40_000,     // Cloudflare: 100.000
  storageBytes: 300 * 1024 * 1024, // Cloudflare: veritabanı başına 500 MB
  fileBytes: 100 * 1024,
  uploadBytes: 200 * 1024,       // proje sürümü
  homeworkBytes: 60 * 1024,      // ödev: notlama 10 ms işlemci sınırına sığsın
  filesPerUpload: 40,
  users: 150,
  assignments: 200,
  projects: 200,
  submissionsPerUserPerDay: 30,
  versionsPerUserPerDay: 30,
  loginFailsPerDay: 20,
};
