import { describe, expect, it } from "vitest";
import { assertsHeavyDamage } from "./heavy-damage-text";

// Örnekler fırsat eşiğini geçip yalnızca açıklama yüzünden elenen gerçek ilanlardan (5 Ara 2026).
describe("açıklamada ağır hasar beyanı", () => {
  it("beyanları yakalar", () => {
    for (const text of [
      "Ağır hasar kayıtlıdır. Kaput değişen.",
      "aracımız ağır hasarlıdır 4 lastik yenidir",
      "AĞIR HASAR KAYITLI ÇEKME BELGELİDİR",
      "sigorta şişirmesinde ağır hasar kayıtlı olarak geçiyor",
      "airbag açtığı için 31000 tl ağır hasar kayıtlıdır",
      "aracın 2 adet tramer kaydı olup ağır hasarlıdır.",
      "ağır hasarlı lastikleri sıfır motor şanzıman kusursuz",
      "ağır hasarlı masrafı yok",
      "ağır hasar kaydı var, pert değil",
      "25 bin₺ ağır hasar geçen kayıt var",
      "Pertli araçtır, ucuz",
      "airbag değişmiştir",
      "ihaleden alınmıştır",
    ]) {
      expect(assertsHeavyDamage(text), text).toBe(true);
    }
  });

  it("olumsuzlanmış ifadeleri beyan saymaz", () => {
    for (const text of [
      "*ağır hasar & pert vs yoktur tavan şase ana yerler hatasızdır",
      "haziran tarihli trameri bulunuyor. ağır hasar yoktur. şase orijinal",
      "ağır hasar kayıtlı değildir! sadece tampon",
      "trameri vardır, ağır hasar kaydı yoktur. hava yastıkları işlemsiz",
      "ağır kaza yok ağır hasar yok, şase airbag vs işlem yok",
      "Araç ağır hasarlı değildir.",
      "ağır hasarsız, boyasız",
      "hasarlı veya taksi çıkması araç satmamaktadır",
      "airbag açmamıştır sadece tamponda çatlak",
      "hava yastığı değişmemiştir",
      "çekme belgeli değildir",
    ]) {
      expect(assertsHeavyDamage(text), text).toBe(false);
    }
  });

  it("Türkçe karaktersiz yazılmış beyanları da yakalar", () => {
    for (const text of ["taramer agir hasarli gecmektedir", "agir hasar kaydi vardir", "sol perde airbag acmistir", "CEKME BELGELIDIR"]) {
      expect(assertsHeavyDamage(text), text).toBe(true);
    }
  });

  it("airbag 'açmadı' dense de aynı cümlede değiştirildiyse beyan sayar", () => {
    expect(assertsHeavyDamage("sol perde ve koltuk airbag açmadı neticesinde orjinali ile birebir değiştirilmiştir , kesinlikle direnç yoktur")).toBe(true);
  });

  it("bir beyan ve bir olumsuzluk birlikteyse beyan sayar", () => {
    expect(assertsHeavyDamage("ağır hasar kaydı yoktur ama airbag açmış")).toBe(true);
    expect(assertsHeavyDamage("pert kaydı yoktur, şase hasarlı")).toBe(true);
  });

  it("boş metinde hüküm vermez", () => {
    expect(assertsHeavyDamage("")).toBe(false);
    expect(assertsHeavyDamage(undefined)).toBe(false);
    expect(assertsHeavyDamage("Boya yok, değişen yok, tramer kaydı yok.")).toBe(false);
  });
});
