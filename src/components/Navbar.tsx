"use client";

import { usePathname } from "next/navigation";
import { NavLink as Link } from "@/components/NavLink";
import { Avatar } from "@/components/Avatar";
import { useViewer } from "@/components/useViewer";
import { LogoutButton } from "@/components/LogoutButton";
import { Logo } from "@/components/Logo";
import { NotificationBell } from "@/components/NotificationBell";
import { MobileMenu } from "@/components/MobileMenu";
import { ThemeToggle } from "@/components/ThemeToggle";

type NavItem = { href: string; label: string; title?: string };

const LINKS: NavItem[] = [
  { href: "/", label: "Keşfet" },
  { href: "/analytics", label: "Analiz" },
  { href: "/deger-kaybi", label: "Değer Kaybı" },
  { href: "/predict", label: "Fiyat Tahmini" },
  { href: "/compare", label: "Karşılaştır" },
  { href: "/map", label: "Harita" },
];

/** Yalnız giriş yapınca görünenler. */
const MEMBER_LINKS: NavItem[] = [
  { href: "/favorites", label: "Favoriler" },
  { href: "/radar", label: "Radar", title: "Kriterine uyan ilan düşünce haber ver" },
  { href: "/offers", label: "Tekliflerim" },
  { href: "/listings", label: "İlanlarım" },
  { href: "/sell", label: "İlan Ver" },
];

/** Geniş ekranda iki satır: üstte logo, arama ve hesap; altta bölümler. Üyelikle gelen bağlantılar üçüncü satıra taşmaz. */
export function Navbar() {
  const pathname = usePathname();
  // Giriş işareti yoksa sunucuya hiç sorulmaz (bkz. useViewer); sayfadaki diğer parçalarla tek istek paylaşılır.
  const { viewer: user, ready } = useViewer();

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[var(--nav-bg)] backdrop-blur-xl">
      <div className="container flex flex-wrap items-center justify-between gap-3 py-3 md:flex-nowrap md:gap-5 md:pb-1.5">
        <Link href="/" className="shrink-0">
          <span className="hidden md:block"><Logo /></span>
          <span className="md:hidden"><Logo compact /></span>
        </Link>

        <div className="flex items-center gap-2 md:hidden">
          <ThemeToggle />
          {user && <NotificationBell />}
          <MobileMenu isLoggedIn={!!user} isAdmin={user?.role === "admin"} name={user?.name} ready={ready} />
        </div>

        <form action="/" method="get" className="order-last w-full md:order-none md:max-w-xl md:flex-1">
          <div className="relative">
            <svg
              width="16" height="16" viewBox="0 0 24 24" fill="none"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
              aria-hidden
            >
              <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
              <path d="m20 20-3.8-3.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <input
              name="q"
              type="search"
              placeholder="Marka, model, şehir ara…"
              aria-label="Araç ara"
              className="input input-search w-full text-sm"
            />
          </div>
        </form>

        <div className="hidden shrink-0 items-center gap-2 text-sm md:flex">
          <ThemeToggle />
          {user ? (
            <>
              <NotificationBell />
              <Link href="/profile" className="user-pill transition hover:brightness-110" title="Profilim">
                <Avatar name={user.name} avatar={user.avatar} size={22} />
                <span className="max-lg:sr-only">{user.name}</span>
              </Link>
              <LogoutButton />
            </>
          ) : ready ? (
            <>
              <Link href="/login" className="nav-link">
                Giriş
              </Link>
              <Link href="/register" className="btn btn-primary px-4 py-2 text-sm">
                Kayıt Ol
              </Link>
            </>
          ) : (
            <div className="h-8 w-24 rounded-full bg-white/5 animate-pulse" />
          )}
        </div>
      </div>

      <nav aria-label="Bölümler" className="nav-scroll container hidden gap-1 overflow-x-auto pb-2 text-sm [scrollbar-width:none] md:flex [&::-webkit-scrollbar]:hidden">
        {[...LINKS, ...(user ? MEMBER_LINKS : []), ...(user?.role === "admin" ? [{ href: "/admin", label: "Yönetim" }] : [])].map((link) => (
          <Link
            key={link.href}
            href={link.href}
            title={link.title}
            aria-current={(link.href === "/" ? pathname === "/" : pathname?.startsWith(link.href)) ? "page" : undefined}
            className="nav-link shrink-0 whitespace-nowrap"
          >
            {link.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
