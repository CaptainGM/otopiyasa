import 'dart:convert';
import 'dart:math' as math;
import 'dart:ui';

import 'package:latlong2/latlong.dart';

/// İlan haritasının görünüm mantığı (çizimden bağımsız). Web'deki src/lib/map-view.ts ile aynı kuralları uygular ve aynı sınır
/// dosyasını kullanır (assets/tr_provinces.json, Natural Earth 1:10m, kamu malı); iki tarafın testleri aynı sonucu bekler.

class Province {
  Province({required this.name, required this.label, required this.south, required this.west, required this.north, required this.east, required this.rings});

  final String name;

  /// Adın yazılacağı nokta: sınırların içinde kalan orta yer.
  final LatLng label;
  final double south;
  final double west;
  final double north;
  final double east;
  final List<List<LatLng>> rings;

  bool contains(LatLng point) {
    if (point.latitude < south || point.latitude > north || point.longitude < west || point.longitude > east) return false;
    return rings.any((ring) => _inside(ring, point));
  }

  static bool _inside(List<LatLng> ring, LatLng p) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      final a = ring[i];
      final b = ring[j];
      if ((a.latitude > p.latitude) == (b.latitude > p.latitude)) continue;
      final x = (b.longitude - a.longitude) * (p.latitude - a.latitude) / (b.latitude - a.latitude) + a.longitude;
      if (p.longitude < x) inside = !inside;
    }
    return inside;
  }
}

/// Sıkıştırılmış sınır çizgisi (Google polyline, 3 basamak) → noktalar.
List<LatLng> decodeRing(String text) {
  final out = <LatLng>[];
  var index = 0;
  var lat = 0;
  var lng = 0;
  int next() {
    var shift = 0;
    var value = 0;
    int byte;
    do {
      byte = text.codeUnitAt(index++) - 63;
      value |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return value & 1 == 1 ? ~(value >> 1) : value >> 1;
  }

  while (index < text.length) {
    lat += next();
    lng += next();
    out.add(LatLng(lat / 1000, lng / 1000));
  }
  return out;
}

List<Province> parseProvinces(String json) => [
      for (final p in jsonDecode(json) as List<dynamic>)
        Province(
          name: p['n'] as String,
          label: LatLng((p['c'][0] as num).toDouble(), (p['c'][1] as num).toDouble()),
          south: (p['b'][0] as num).toDouble(),
          west: (p['b'][1] as num).toDouble(),
          north: (p['b'][2] as num).toDouble(),
          east: (p['b'][3] as num).toDouble(),
          rings: [for (final r in p['r'] as List<dynamic>) decodeRing(r as String)],
        ),
    ];

/// 1, 2, 5, 10, 20, 50… dizisinde değere en yakın sayı.
int niceNumber(num value) {
  if (value <= 1) return 1;
  // Yuvarlama payı: log10(1000) kayan noktada 2,9999… çıkabiliyor.
  final base = math.pow(10, (math.log(value) / math.ln10 + 1e-9).floor()).toInt();
  var best = base;
  for (final option in [2 * base, 5 * base, 10 * base]) {
    if (math.log(option / value).abs() < math.log(best / value).abs()) best = option;
  }
  return best;
}

/// İl renklerinin eşikleri: ilanlı illerin %20, %45, %70 ve %90'lık dilimleri, yuvarlak sayıya çekilmiş. Süzgeç değişince eşikler
/// de küçülür; sabit eşikte bütün harita tek renge düşüyordu. Dönen dizi artan ve tekrarsızdır.
List<int> countSteps(Iterable<int> counts) {
  final sorted = counts.where((n) => n > 0).toList()..sort();
  if (sorted.isEmpty) return const [];
  final steps = {
    for (final q in const [0.2, 0.45, 0.7, 0.9]) niceNumber(sorted[math.min(sorted.length - 1, (q * sorted.length).floor())]),
  }.where((n) => n > 1).toList()
    ..sort();
  return steps;
}

/// 0: ilan yok; 1…(eşik sayısı + 1): açıktan koyuya renk basamağı.
int stepOf(int count, List<int> steps) => count <= 0 ? 0 : 1 + steps.where((limit) => count >= limit).length;

/// Sunucunun il/ilçe bazında topladığı ilan kümesi (/api/map).
class MapCluster {
  MapCluster({required this.key, required this.city, required this.district, required this.point, required this.count, required this.minPrice});

  factory MapCluster.fromJson(Map<String, dynamic> json) => MapCluster(
        key: json['key']?.toString() ?? '',
        city: json['city']?.toString() ?? '',
        // districtLabel: sunucunun verdiği Türkçe yazılış ("Çerkezköy"); eski sunucuda yoksa ham ad.
        district: ((json['district']?.toString() ?? '').isEmpty ? '' : (json['districtLabel'] ?? json['district'])).toString(),
        point: LatLng((json['lat'] as num?)?.toDouble() ?? 0, (json['lng'] as num?)?.toDouble() ?? 0),
        count: (json['count'] as num?)?.toInt() ?? 0,
        minPrice: (json['minPrice'] as num?)?.toInt() ?? 0,
      );

  final String key;
  final String city;

  /// Boşsa ilan yalnız il bilgisi taşıyordur.
  final String district;
  final LatLng point;
  final int count;
  final int minPrice;

  String get name => district.isEmpty ? 'İlçesi belirtilmemiş' : district;
}

typedef CityTotal = ({String city, int count, int minPrice});

/// İlçe kümelerinden il toplamları, çok ilandan aza.
List<CityTotal> cityTotals(Iterable<MapCluster> clusters) {
  final byCity = <String, CityTotal>{};
  for (final c in clusters) {
    final t = byCity[c.city];
    byCity[c.city] = t == null
        ? (city: c.city, count: c.count, minPrice: c.minPrice)
        : (
            city: c.city,
            count: t.count + c.count,
            minPrice: c.minPrice > 0 && (t.minPrice == 0 || c.minPrice < t.minPrice) ? c.minPrice : t.minPrice,
          );
  }
  return byCity.values.toList()..sort((a, b) => b.count.compareTo(a.count));
}

/// İlan sayısına göre daire yarıçapı: sayı içine sığar, en kalabalık ilçe en çok iki katına çıkar.
double bubbleRadius(int count) => math.min(32, 13 + 5.2 * math.log(math.max(1, count)) / math.ln10).roundToDouble();

class Bubble<T> {
  Bubble({required this.lead, required this.count, required this.at, required this.radius}) : members = [lead];

  /// En kalabalık üye; daire onun yerinde durur ve onun adını taşır.
  final T lead;
  final List<T> members;
  int count;
  final Offset at;
  double radius;
}

/// Ekranda üst üste binen ilçeleri tek dairede toplar: kalabalıktan başlanır, değdiği daireye katılır. Yaklaştıkça noktalar
/// birbirinden uzaklaşır ve daireler kendiliğinden ayrılır.
List<Bubble<T>> mergeBubbles<T>(Iterable<T> items, {required int Function(T) count, required Offset Function(T) at, double gap = 3}) {
  final bubbles = <Bubble<T>>[];
  for (final item in items.toList()..sort((a, b) => count(b).compareTo(count(a)))) {
    final point = at(item);
    final n = count(item);
    final radius = bubbleRadius(n);
    final hit = bubbles.where((b) => (b.at - point).distance < b.radius + radius + gap).firstOrNull;
    if (hit == null) {
      bubbles.add(Bubble(lead: item, count: n, at: point, radius: radius));
      continue;
    }
    hit.members.add(item);
    hit.count += n;
    hit.radius = math.max(hit.radius, bubbleRadius(hit.count));
  }
  return bubbles;
}

/// Sırayla yerleştirir; öncekilerden birine değen etiket atlanır. Dönen dizi yazılacak etiketlerin sıra numaralarıdır.
List<int> pickLabels(List<Rect> boxes, {double gap = 2}) {
  final placed = <Rect>[];
  final picked = <int>[];
  for (var i = 0; i < boxes.length; i++) {
    if (placed.any((p) => p.inflate(gap).overlaps(boxes[i]))) continue;
    placed.add(boxes[i]);
    picked.add(i);
  }
  return picked;
}

/// İlçe adları dairenin altına yazılır; başka bir daireye ya da daha kalabalık ilçenin adına değen ad yazılmaz (ad, daireye
/// dokununca zaten görünür). Dönen küme adı yazılacak dairelerin sıra numaralarıdır.
Set<int> bubbleNames<T>(List<Bubble<T>> bubbles, double Function(Bubble<T>) widthOf, {double height = 14}) {
  final taken = [for (final b in bubbles) Rect.fromCircle(center: b.at, radius: b.radius)];
  final named = <int>{};
  for (var i = 0; i < bubbles.length; i++) {
    final b = bubbles[i];
    final box = Rect.fromCenter(center: b.at + Offset(0, b.radius + 3 + height / 2), width: widthOf(b), height: height);
    var clash = false;
    for (var j = 0; j < taken.length && !clash; j++) {
      clash = j != i && taken[j].overlaps(box);
    }
    if (clash) continue;
    taken.add(box);
    named.add(i);
  }
  return named;
}

/// Haritanın il renkleri (web'deki --map-0…5 ile aynı): tek rengin basamakları, 0 ilan yok demektir.
const mapStepsDark = [Color(0xFF16181D), Color(0xFF2E271B), Color(0xFF524022), Color(0xFF85632A), Color(0xFFBD8A30), Color(0xFFF2B544)];
const mapStepsLight = [Color(0xFFE6E2D8), Color(0xFFF7EAD0), Color(0xFFF0D296), Color(0xFFE3B152), Color(0xFFB87A12), Color(0xFF7A4D06)];
