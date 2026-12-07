import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/utils/certainty.dart';

void main() {
  group('teknik veri kesinliği (alan bazında)', () {
    test('ilanın kendi değeri, eşdeğer ilanlar ve resmi site kesin; katalog ve türetilmiş tahmin', () {
      expect(isCertainSpecSource('listing', 'derived'), isTrue);
      expect(isCertainSpecSource('equivalent', 'catalog'), isTrue);
      expect(isCertainSpecSource('web', 'web'), isTrue);
      expect(isCertainSpecSource('catalog', 'web'), isFalse);
      expect(isCertainSpecSource('derived', 'listing'), isFalse);
    });

    test('alan kaynağı olmayan eski yanıtta bloğun kaynağına bakılır', () {
      expect(isCertainSpecSource(null, 'web'), isTrue);
      expect(isCertainSpecSource(null, 'listing'), isTrue);
      expect(isCertainSpecSource(null, 'catalog'), isFalse);
      expect(isCertainSpecSource(null, null), isFalse);
    });

    test('TechnicalSpecs.fromJson alan kaynağını okur', () {
      final specs = TechnicalSpecs.fromJson({
        'fuelTank': '50 L',
        'acceleration': 10.2,
        'specSource': 'derived',
        'fieldSource': {'fuelTank': 'equivalent', 'acceleration': 'derived'},
      });
      expect(specs.isCertain('fuelTank'), isTrue);
      expect(specs.isCertain('acceleration'), isFalse);
      expect(specs.isCertain('torque'), isFalse);
    });
  });

  group('donanım kesinliği', () {
    test('ilan ve yasal zorunluluk kesin; paket payı ve kural tahmin', () {
      expect(isCertainEquipmentSource('ilan'), isTrue);
      expect(isCertainEquipmentSource('mevzuat'), isTrue);
      expect(isCertainEquipmentSource('paket'), isFalse);
      expect(isCertainEquipmentSource('kural'), isFalse);
      expect(const EquipmentItem(id: 'absEsp', name: 'ESP', present: true, status: 'var', source: 'mevzuat').isEstimate, isFalse);
      expect(const EquipmentItem(id: 'isofix', name: 'ISOFIX', present: true, status: 'var', source: 'kural').isEstimate, isTrue);
      // Dayanağı olmayan eski yanıt düz gösterilir.
      expect(const EquipmentItem(id: 'x', name: 'X', present: true).isEstimate, isFalse);
    });
  });

  group('beygir gösterimi', () {
    test('kaynağın aralığı aralık olarak yazılır', () {
      expect(horsepowerText(sourceSite: 'otomerkezi', horsepower: 101, horsepowerRange: [101, 125]), '101–125 HP');
      expect(horsepowerText(sourceSite: 'arabam', horsepower: 50, horsepowerRange: [0, 50]), "50 HP'ye kadar");
    });

    test('eski kayıttaki alt sınır (101, 126, 151 ...) aralık sayılır; tam değer olduğu gibi', () {
      expect(horsepowerText(sourceSite: 'arabam', horsepower: 101), '101–125 HP');
      expect(horsepowerText(sourceSite: 'arabam', horsepower: 115), '115 HP');
      expect(horsepowerText(sourceSite: 'otokoc', horsepower: 101), '101 HP');
    });

    test('doldurulmuş değer tam sayıdır; bilinmeyen boş', () {
      expect(horsepowerText(sourceSite: 'arabam', horsepower: 115, horsepowerRange: [101, 125], horsepowerFilled: true), '115 HP');
      expect(horsepowerText(sourceSite: 'arabam', horsepower: null), isNull);
      expect(horsepowerText(sourceSite: 'arabam', horsepower: 0), isNull);
    });

    test('CarListing.fromJson aralığı ve doldurma işaretini okur', () {
      Map<String, dynamic> json(Map<String, dynamic> features) => {'_id': 'a', 'sourceSite': 'arabam', 'features': features};
      expect(CarListing.fromJson(json({'horsepower': 101})).horsepowerLabel, '101–125 HP');
      expect(
        CarListing.fromJson(json({
          'horsepower': 115,
          'horsepowerRange': [101, 125],
          'filledFrom': {'horsepower': 'esdeger'},
        })).horsepowerLabel,
        '115 HP',
      );
      expect(CarListing.fromJson(json({'horsepower': 115, 'filledFrom': {'horsepower': null}})).horsepowerLabel, '115 HP');
    });
  });
}
