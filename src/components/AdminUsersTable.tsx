"use client";

import { useCallback, useEffect, useState } from "react";
import { RemoveAvatarButton } from "@/components/RemoveAvatarButton";
import { Empty, fmt, Notice, Pager, Panel, Pill, SearchBox, Skeleton, trDate } from "@/components/admin/ui";

interface AdminUserItem {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  emailVerified: boolean;
  business: { name: string; status: string } | null;
  favorites: number;
  avatarType?: string | null;
  createdAt: string | null;
}

interface UsersPage {
  users: AdminUserItem[];
  total: number;
  pageSize: number;
}

const BUSINESS: Record<string, string> = { pending: "Onay bekliyor", approved: "İşletme", rejected: "Başvurusu reddedildi" };

/** Üyeler: arama ve sayfalama sunucuda. */
export function AdminUsersTable({ initialCount }: { initialCount?: number }) {
  const [data, setData] = useState<UsersPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [applied, setApplied] = useState("");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/users?q=${encodeURIComponent(applied)}&page=${page}`);
      if (!res.ok) throw new Error();
      setData(await res.json());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [applied, page]);
  useEffect(() => {
    void load();
  }, [load]);

  const total = data?.total ?? initialCount ?? 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Panel
      icon="users"
      title="Üyeler"
      note={applied ? `"${applied}" için ${fmt(total)} üye bulundu.` : `${fmt(total)} üye, en yenisi üstte.`}
      actions={
        <SearchBox
          value={search}
          onChange={setSearch}
          placeholder="Ad ya da e-posta ara"
          onSubmit={(value) => {
            setPage(1);
            setApplied(value.trim());
          }}
        />
      }
      flush
    >
      {failed && (
        <div className="px-4 pb-4 sm:px-5">
          <Notice tone="bad">Üyeler alınamadı.</Notice>
        </div>
      )}
      {!data ? (
        !failed && (
          <div className="px-4 pb-5 sm:px-5">
            <Skeleton rows={6} />
          </div>
        )
      ) : data.users.length === 0 ? (
        <div className="px-4 pb-5 sm:px-5">
          <Empty icon="users" title="Üye bulunamadı" />
        </div>
      ) : (
        <div className={`overflow-x-auto border-t border-[var(--border)] transition ${loading ? "opacity-50" : ""}`}>
          <table className="admin-table stack">
            <thead>
              <tr>
                <th>Üye</th>
                <th>Durum</th>
                <th className="n">Favori</th>
                <th className="n">Kayıt</th>
                <th className="n">Profil fotoğrafı</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((user) => (
                <tr key={user.id}>
                  <td className="[overflow-wrap:anywhere]">
                    <p className="font-semibold">{user.name}</p>
                    <p className="text-xs text-[var(--muted)]">{user.email}</p>
                  </td>
                  <td data-label="Durum">
                    <span className="flex flex-wrap gap-1.5 max-sm:justify-end">
                      {user.role === "admin" && <Pill tone="info">Yönetici</Pill>}
                      {user.business && <Pill tone={user.business.status === "approved" ? "ok" : user.business.status === "pending" ? "warn" : "mute"}>{BUSINESS[user.business.status] ?? "İşletme hesabı"}</Pill>}
                      {user.emailVerified ? <span className="text-[var(--muted)]">E-postası doğrulanmış</span> : <Pill tone="warn">E-posta doğrulanmamış</Pill>}
                    </span>
                  </td>
                  <td className="n" data-label="Favori">
                    {fmt(user.favorites)}
                  </td>
                  <td className="n text-[var(--muted)]" data-label="Kayıt">
                    {trDate(user.createdAt)}
                  </td>
                  <td className="n" data-label="Profil fotoğrafı">
                    {user.avatarType === "photo" ? <RemoveAvatarButton userId={user.id} /> : <span className="nil text-[var(--faint)]">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && <Pager page={page} pages={pages} busy={loading} onGo={setPage} />}
    </Panel>
  );
}
