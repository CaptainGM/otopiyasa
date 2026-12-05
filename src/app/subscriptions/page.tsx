import { redirect } from "next/navigation";

/** Eski "Bildirim Abonelikleri" sayfası radara taşındı. */
export default function SubscriptionsPage() {
  redirect("/radar");
}
