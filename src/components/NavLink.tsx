"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * Gezinti bağlantısı (telefondaki alt menü):
 * - Ön yükleme Next'in otomatik kipinde: sabit sayfalar tümüyle, dinamik sayfalar (ana sayfa, favoriler, giriş) yalnız
 *   yükleniyor iskeletine kadar alınır. Eskiden prefetch={true} her sayfa açılışında 7 sayfayı tam çizdiriyordu; ana sayfanın
 *   tam ön yüklemesi 122 KB ham RSC idi (otomatikte 18 KB). Bu hem 0,1 çekirdekli sunucuyu hem kullanıcının hücresel verisini
 *   yiyordu (9 Ara ölçümü).
 * - Dokunma/üzerine gelme anında hedef sayfa tam alınır: kullanıcı gerçekten gitmek üzere.
 */
export function NavLink({ href, onMouseEnter, onFocus, ...props }: ComponentProps<typeof Link>) {
  const router = useRouter();

  const handleHover = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (typeof href === "string" && !href.startsWith("http") && !href.startsWith("#")) {
      router.prefetch(href);
    }
    onMouseEnter?.(e);
  };

  const handleFocus = (e: React.FocusEvent<HTMLAnchorElement>) => {
    if (typeof href === "string" && !href.startsWith("http") && !href.startsWith("#")) {
      router.prefetch(href);
    }
    onFocus?.(e);
  };

  return (
    <Link
      href={href}
      onMouseEnter={handleHover}
      onFocus={handleFocus}
      {...props}
    />
  );
}
