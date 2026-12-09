import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sıkıştırmayı Render'ın önündeki kenar yapıyor: Next'in sıkıştırıcısı yalnız gzip bilir, canlıda HTML, JSON ve RSC yanıtları
  // yine de br ile geliyor (9 Ara ölçümü), yani kenar yanıtı açıp yeniden sıkıştırıyor. Node'da gzip 0,1 çekirdeğin payından
  // yiyordu (zlib iş parçacığı da aynı kotadan harcar); işi tek yere, kenara bırakıyoruz.
  compress: false,
  poweredByHeader: false,
  reactStrictMode: true,
  // Render 512 MB ücretsiz planda Next.js ISR/veri bellek önbelleğini dar tut (varsayılan 50 MB)
  cacheMaxMemorySize: 16 * 1024 * 1024,
  experimental: {
    // Next açılışta 152 sayfa/route girişinin hepsini (16 MB sunucu kodu) önceden yükleyip derliyordu. Render'ın 0,1 çekirdeğinde
    // bu, bağlantı kabul edildikten sonra 16 sn'lik tek parça olay döngüsü kilidiydi (9 Ara ölçümü: süreç 29. sn'de 16,3 sn; o
    // pencerede hiçbir iş bitmemiş). Kapalıyken her giriş ilk isteğinde yüklenir; yönetici sayfaları gibi hiç açılmayanlar hiç
    // derlenmez, bellekte de yer tutmaz. Ana uçları açılış ısıtması zaten çağırıyor (bkz. instrumentation.ts).
    // NEXT_PRELOAD_ENTRIES=1 eski davranışa döner (ölçüm için).
    preloadEntriesOnStart: process.env.NEXT_PRELOAD_ENTRIES === "1",
  },
  serverExternalPackages: ["playwright", "playwright-core"],
  // Geliştirme sunucusu proje klasörünün tamamını izliyordu: tarama her ilanda logs/ içine ilerleme yazdığı için
  // sunucu saniyede bir yeniden derleniyordu ("Compiled in 1.5s" satırları, sürekli işlemci). Kaynak kodu dışındaki
  // klasörler izlenmez.
  webpack: (config, { dev }) => {
    if (dev) {
      config.watchOptions = {
        ...config.watchOptions,
        ignored: ["**/node_modules/**", "**/.git/**", "**/.next/**", "**/logs/**", "**/scratch/**", "**/mobile/**", "**/*.apk"],
      };
    }
    return config;
  },
  eslint: {
    // Run ESLint through the package script; keep production builds independent of lint startup.
    ignoreDuringBuilds: true,
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "www.sahibinden.com" },
      { protocol: "https", hostname: "*.sahibinden.com" },
      { protocol: "https", hostname: "www.arabam.com" },
      { protocol: "https", hostname: "*.mncdn.com" },
      { protocol: "https", hostname: "asset.otomerkezi.net" },
      { protocol: "https", hostname: "*.otokoc.com.tr" },
    ],
  },
  async headers() {
    const allowedOrigin = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    // Kullanıcıdan bağımsız sayfalar (ana sayfa 670 KB'tı ve her ziyaret sunucuya gidiyordu): yalnızca Vercel CDN'i
    // saklar (tarayıcıya giden Cache-Control değişmez). Giriş yapmış kullanıcıya özel arayüz içeren sayfalar
    // (ilan ayrıntısı, profil, ilanlarım...) burada YOK.
    const cdnPage = (seconds: number, stale: number) => [
      {
        key: "Cache-Control",
        value: `public, s-maxage=${seconds}, stale-while-revalidate=${stale}`,
      },
      {
        key: "CDN-Cache-Control",
        value: `public, s-maxage=${seconds}, stale-while-revalidate=${stale}`,
      },
      {
        key: "Vercel-CDN-Cache-Control",
        value: `public, s-maxage=${seconds}, stale-while-revalidate=${stale}`,
      },
    ];
    return [
      { source: "/", headers: cdnPage(300, 1800) },
      { source: "/analytics", headers: cdnPage(600, 3600) },
      { source: "/map", headers: cdnPage(600, 3600) },
      { source: "/predict", headers: cdnPage(3600, 86400) },
      { source: "/compare", headers: cdnPage(3600, 86400) },
      {
        source: "/api/:path*",
        headers: [
          { key: "Access-Control-Allow-Origin", value: allowedOrigin },
          { key: "Access-Control-Allow-Methods", value: "GET,POST,DELETE,OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type, Authorization" },
        ],
      },
    ];
  },
};

export default nextConfig;
