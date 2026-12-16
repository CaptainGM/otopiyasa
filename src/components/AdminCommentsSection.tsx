"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { Empty, fmt, Notice, Panel, SearchBox, Skeleton, trDateTime } from "@/components/admin/ui";
import { formatPrice } from "@/lib/utils";

interface AdminCommentItem {
  _id: string;
  car?: {
    _id?: string;
    title?: string;
    price?: number;
    imageUrl?: string;
  } | null;
  user?: {
    _id?: string;
    name?: string;
    email?: string;
  } | null;
  text: string;
  rating: number;
  createdAt: string;
}

/** İlanlara yazılan yorumlar: okuma, arama ve uygunsuz olanı silme. */
export function AdminCommentsSection() {
  const [comments, setComments] = useState<AdminCommentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/admin/comments")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data?.comments && setComments(data.comments))
      .finally(() => setLoading(false));
  }, []);

  const filtered = comments.filter((c) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    const textMatch = c.text.toLowerCase().includes(q);
    const userMatch = (c.user?.name || "").toLowerCase().includes(q) || (c.user?.email || "").toLowerCase().includes(q);
    const carMatch = (c.car?.title || "").toLowerCase().includes(q);
    return textMatch || userMatch || carMatch;
  });

  async function handleDelete(commentId: string) {
    if (!window.confirm("Bu kullanıcı yorumunu silmek istediğine emin misin?")) {
      return;
    }

    setDeletingId(commentId);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/admin/comments", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentId, reason: "Yönetici paneli üzerinden silindi" }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Yorum silinemedi");

      setComments((prev) => prev.filter((c) => c._id !== commentId));
    } catch (err: any) {
      setErrorMsg(err.message || "İşlem sırasında bir hata oluştu");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Panel
      id="admin-comments"
      icon="chat"
      title="Yorumlar"
      note={comments.length > 0 ? `İlanlara yazılan son ${fmt(comments.length)} yorum.` : undefined}
      actions={comments.length > 0 && <SearchBox value={search} onChange={setSearch} placeholder="Yorum, üye, araç ara" />}
    >
      {errorMsg && (
        <div className="mb-4">
          <Notice tone="bad" onClose={() => setErrorMsg(null)}>
            {errorMsg}
          </Notice>
        </div>
      )}
      {loading ? (
        <Skeleton rows={3} height={72} />
      ) : filtered.length === 0 ? (
        <Empty icon="chat" title={search ? "Aramaya uyan yorum yok" : "Henüz yorum yok"} />
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {filtered.map((item) => (
            <li key={item._id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-[var(--muted)]">
                  <b className="font-semibold text-[var(--text)]">{item.user?.name || "Silinmiş üye"}</b>
                  {item.rating > 0 && <Stars rating={item.rating} />}
                  <span>{trDateTime(item.createdAt)}</span>
                </p>
                <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--text)]">{item.text}</p>
                <p className="mt-1.5 text-[13px] text-[var(--muted)]">
                  {item.car ? (
                    <>
                      <Link href={`/cars/${item.car._id}`} target="_blank" className="font-medium text-[var(--accent)] hover:underline">
                        {item.car.title || "İlanı aç"}
                      </Link>
                      {item.car.price ? `, ${formatPrice(item.car.price)}` : ""}
                    </>
                  ) : (
                    "İlan silinmiş"
                  )}
                </p>
              </div>
              <button type="button" onClick={() => handleDelete(item._id)} disabled={deletingId === item._id} data-tone="bad" className="btn btn-tone btn-sm shrink-0 self-start">
                <Icon name="trash" size={15} />
                {deletingId === item._id ? "Siliniyor…" : "Sil"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Stars({ rating }: { rating: number }) {
  return (
    <span className="inline-flex" role="img" aria-label={`5 üzerinden ${rating}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon key={n} name="star" size={14} className={n <= rating ? "fill-current text-[var(--accent)]" : "text-[var(--faint)]"} />
      ))}
    </span>
  );
}
