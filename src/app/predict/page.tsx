import { PricePredictorForm } from "@/components/PricePredictorForm";

export default function PredictPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Fiyat Tahmini</h1>
        <p className="text-slate-500">
          Marka, model, yıl ve kilometreyi gir; aynı aracın yayındaki ve satılmış ilanlarına bakıp piyasa değerini hesaplayalım.
        </p>
      </div>
      <PricePredictorForm />
    </div>
  );
}
