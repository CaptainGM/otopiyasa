import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/utils/turkey_date.dart';

void main() {
  group('Türkiye günü', () {
    test('gece yarısına yakın UTC anı Türkiye\'de ertesi güne düşer', () {
      // 12 Aralık 21:30 UTC = 13 Aralık 00:30 Türkiye saati
      final moment = DateTime.utc(2026, 12, 12, 21, 30);
      expect(turkeyDayOf(moment), '13.12.2026');
      expect(turkeyToday(moment), '13.12.2026');
      expect(turkeyDateTimeOf(moment), '13.12.2026 00:30');
    });

    test('20:59 UTC hâlâ aynı gün', () {
      expect(turkeyDayOf(DateTime.utc(2026, 12, 12, 20, 59)), '12.12.2026');
    });

    test('dün ve geçen günler ay ve yıl dönümünü doğru geçer', () {
      final now = DateTime.utc(2027, 1, 1, 9); // Türkiye 1 Ocak 12:00
      expect(turkeyDaysAgo(1, now), '31.12.2026');
      expect(turkeyDaysAgo(32, now), '30.11.2026');
    });

    test('ISO metni okunamazsa null döner', () {
      expect(turkeyDayOfIso('2026-12-12T21:30:00.000Z'), '13.12.2026');
      expect(turkeyDayOfIso(''), isNull);
      expect(turkeyDayOfIso(null), isNull);
      expect(turkeyDayOfIso('dün'), isNull);
    });
  });

  group('parseTrDay', () {
    test('geçerli günü takvim gününe çevirir', () {
      expect(parseTrDay('13.12.2026'), DateTime(2026, 12, 13));
    });

    test('taşan ya da bozuk biçimleri reddeder', () {
      expect(parseTrDay('31.02.2026'), isNull);
      expect(parseTrDay('2026-12-13'), isNull);
      expect(parseTrDay('3.12.2026'), isNull);
      expect(parseTrDay(null), isNull);
    });

    test('ay dönümünde tarih sırası metin sırasından farklıdır', () {
      // Metin olarak "30.11.2026" > "13.12.2026"; tarih olarak tersi. Aralık tablosu bu yüzden tarihe göre sıralanır.
      final days = ['30.11.2026', '13.12.2026', '01.12.2026']
        ..sort((a, b) => parseTrDay(b)!.compareTo(parseTrDay(a)!));
      expect(days, ['13.12.2026', '01.12.2026', '30.11.2026']);
    });
  });

  test('gün adı ve kısa yazım', () {
    expect(trWeekdayOf('13.12.2026'), 'Pazar');
    expect(trWeekdayOf('14.12.2026'), 'Pazartesi');
    expect(trWeekdayOf('bozuk'), '');
    expect(shortTrDay('13.12.2026'), '13.12');
  });
}
