import 'dart:io';
import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:otopiyasa/utils/map_view.dart';

/// src/lib/map-view.test.ts ile aynı örnekler: web ve uygulama aynı haritayı aynı kurallarla çizer.
void main() {
  final provinces = parseProvinces(File('assets/tr_provinces.json').readAsStringSync());

  group('il sınırları', () {
    test('81 il var ve noktaları kendi sınır kutusunda', () {
      expect(provinces, hasLength(81));
      for (final p in provinces) {
        for (final point in [...p.rings.expand((r) => r), p.label]) {
          expect(point.latitude, inInclusiveRange(p.south - 0.002, p.north + 0.002), reason: p.name);
          expect(point.longitude, inInclusiveRange(p.west - 0.002, p.east + 0.002), reason: p.name);
        }
      }
    });

    test('ad yazılan nokta yalnız kendi ilinin içindedir (dokunulan il doğru bulunur)', () {
      for (final p in provinces) {
        expect(provinces.where((q) => q.contains(p.label)).map((q) => q.name), [p.name]);
      }
    });

    test('bilinen şehir merkezleri doğru ile düşer, deniz ve yurt dışı hiçbirine', () {
      String? at(double lat, double lng) => provinces.where((p) => p.contains(LatLng(lat, lng))).firstOrNull?.name;
      expect(at(39.925, 32.836), 'Ankara');
      expect(at(41.03, 28.98), 'İstanbul');
      expect(at(37.0, 35.32), 'Adana');
      expect(at(43.2, 34.0), isNull);
      expect(at(37.42, -122.08), isNull);
    });
  });

  group('renk basamakları', () {
    test('yuvarlak sayıya çeker', () {
      expect([1, 3, 4, 45, 140, 260, 900, 1000].map(niceNumber), [1, 2, 5, 50, 100, 200, 1000, 1000]);
    });

    test('eşikler verinin dağılımına uyar, artan ve tekrarsızdır', () {
      final steps = countSteps(List.generate(81, (i) => (i + 1) * 10));
      expect(steps, [...{...steps}]..sort());
      expect(steps.length, greaterThanOrEqualTo(3));
      expect(countSteps([]), isEmpty);
      expect(countSteps([1, 1, 1]), isEmpty);
    });

    test('ilan yoksa 0, varsa en az 1', () {
      expect(stepOf(0, [10, 50]), 0);
      expect([1, 10, 49, 50, 900].map((n) => stepOf(n, [10, 50])), [1, 2, 2, 3, 3]);
    });
  });

  group('daireler', () {
    List<Bubble<(String, int, Offset)>> merge(List<(String, int, Offset)> items) => mergeBubbles(items, count: (i) => i.$2, at: (i) => i.$3);

    test('değen ilçeler kalabalık olanda birleşir, uzaktaki ayrı kalır', () {
      final merged = merge([('küçük', 5, const Offset(10, 0)), ('büyük', 900, Offset.zero), ('uzak', 40, const Offset(300, 0))]);
      expect(merged.map((b) => (b.lead.$1, b.count, b.members.length)), [('büyük', 905, 2), ('uzak', 40, 1)]);
    });

    test('toplam ilan sayısı birleşmede kaybolmaz', () {
      final items = List.generate(60, (i) => ('$i', i + 1, Offset((i * 37) % 200, (i * 53) % 150)));
      expect(merge(items).fold(0, (sum, b) => sum + b.count), 60 * 61 ~/ 2);
    });

    test('yarıçap sayıyla büyür, sınırı aşmaz', () {
      expect(bubbleRadius(1), 13);
      expect(bubbleRadius(300), greaterThan(bubbleRadius(30)));
      expect(bubbleRadius(10000000), 32);
    });

    test('ilçe adı komşu daireye değiyorsa yazılmaz', () {
      Bubble<int> b(double x, double y) => Bubble(lead: 0, count: 1, at: Offset(x, y), radius: 15);
      expect(bubbleNames([b(0, 0), b(0, 34), b(200, 0)], (_) => 50), {1, 2});
    });
  });

  test('çakışan etiket atlanır, sıradaki yer bulursa yazılır', () {
    Rect box(double x) => Rect.fromCenter(center: Offset(x, 0), width: 40, height: 20);
    expect(pickLabels([box(0), box(30), box(60)]), [0, 2]);
  });

  test('il toplamı ilçelerin toplamıdır, en düşük fiyatta sıfır sayılmaz', () {
    MapCluster c(String city, int count, int minPrice) => MapCluster(key: '', city: city, district: '', point: const LatLng(0, 0), count: count, minPrice: minPrice);
    expect(cityTotals([c('Ankara', 3, 0), c('İzmir', 9, 50), c('Ankara', 4, 90)]), [
      (city: 'İzmir', count: 9, minPrice: 50),
      (city: 'Ankara', count: 7, minPrice: 90),
    ]);
  });

  test('ilçesi olmayan küme adını söyler, eski sunucuda ham ilçe adı kullanılır', () {
    expect(MapCluster.fromJson({'city': 'Bursa', 'district': '', 'districtLabel': ''}).name, 'İlçesi belirtilmemiş');
    expect(MapCluster.fromJson({'city': 'Tekirdağ', 'district': 'cerkezkoy', 'districtLabel': 'Çerkezköy'}).name, 'Çerkezköy');
    expect(MapCluster.fromJson({'city': 'Tekirdağ', 'district': 'Çorlu'}).name, 'Çorlu');
  });
}
