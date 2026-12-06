import { describe, it, expect } from "vitest";
import { jsonValueAfter, nextFlightText } from "./next-flight";

const push = (s: string) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;

describe("nextFlightText", () => {
  it("parçaları JSON dizgisi olarak çözüp birleştirir (iç içe kaçışlar bozulmaz)", () => {
    const html = `<html>${push('1:{"a":"x\\"y",')}${push('"b":[1,2]}')}<script>self.__next_f.push([0])</script></html>`;
    expect(nextFlightText(html)).toBe('1:{"a":"x\\"y","b":[1,2]}');
  });

  it("bozuk parçayı atlar", () => {
    expect(nextFlightText(`<script>self.__next_f.push([1,"kırık])</script>${push("tamam")}`)).toBe("tamam");
  });
});

describe("jsonValueAfter", () => {
  it("anahtarın ardından gelen nesneyi ya da diziyi çözer", () => {
    const text = 'x:{"sales":{"total":2,"sales":[{"id":1,"city":"İzmir"}]},"y":1}';
    expect(jsonValueAfter<any>(text, '"sales":')?.total).toBe(2);
  });

  it("koşulu sağlamayan eşleşmeyi geçip sonrakine bakar", () => {
    const text = '{"vehicle":{"id":1},"data":{"vehicle":{"id":2,"hardware":{}}}}';
    expect(jsonValueAfter<any>(text, '"vehicle":', (v) => v && v.hardware)?.id).toBe(2);
    expect(jsonValueAfter(text, '"yok":')).toBeUndefined();
  });
});
