import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/utils/fit_words.dart';
import 'package:otopiyasa/utils/tr_text.dart';

void main() {
  Future<BuildContext> pumpContext(WidgetTester tester, {double scale = 1}) async {
    late BuildContext captured;
    await tester.pumpWidget(
      MediaQuery(
        data: MediaQueryData(textScaler: TextScaler.linear(scale)),
        child: Directionality(
          textDirection: TextDirection.ltr,
          child: Builder(builder: (context) {
            captured = context;
            return const SizedBox();
          }),
        ),
      ),
    );
    return captured;
  }

  group('fitWordsFactor', () {
    testWidgets('en uzun sözcük sığıyorsa yazı küçülmez', (tester) async {
      final context = await pumpContext(tester);
      expect(fitWordsFactor(context, ['Sol Ön Kapı'], const TextStyle(fontSize: 10), 200), 1);
    });

    testWidgets('sığmayan sözcükte küçülür; büyük yazı ölçeğinde daha çok, en az minScale', (tester) async {
      final normal = fitWordsFactor(await pumpContext(tester), ['Sol Ön Çamurluk'], const TextStyle(fontSize: 10), 60);
      expect(normal, lessThan(1));
      expect(normal, greaterThanOrEqualTo(0.7));
      final large = fitWordsFactor(await pumpContext(tester, scale: 1.3), ['Sol Ön Çamurluk'], const TextStyle(fontSize: 10), 60);
      expect(large, lessThanOrEqualTo(normal));
      expect(large, greaterThanOrEqualTo(0.7));
    });

    testWidgets('fitWordsStyle yazı boyunu aynı oranda küçültür', (tester) async {
      final context = await pumpContext(tester);
      const style = TextStyle(fontSize: 10);
      final fitted = fitWordsStyle(context, 'Havalandırma', style, 60);
      final factor = fitWordsFactor(context, ['Havalandırma'], style, 60);
      expect(fitted.fontSize, closeTo(10 * factor, 1e-9));
      expect(fitWordsStyle(context, 'Var', style, 60), same(style));
    });
  });

  group('SimilarPrice.tryParse', () {
    test('medyan, emsal sayısı ve ölçüt okunur', () {
      final p = SimilarPrice.tryParse({'median': 949000, 'n': 37, 'label': 'Yıl ±2 ve km yakın', 'key': 'km'});
      expect(p, isNotNull);
      expect(p!.median, 949000);
      expect(p.n, 37);
      expect(p.label, 'Yıl ±2 ve km yakın');
    });

    test('eksik ya da geçersiz değerde null (eski sunucu yanıtı)', () {
      expect(SimilarPrice.tryParse(null), isNull);
      expect(SimilarPrice.tryParse('949000'), isNull);
      expect(SimilarPrice.tryParse({'median': 0, 'n': 5}), isNull);
      expect(SimilarPrice.tryParse({'median': 949000}), isNull);
    });
  });

  test('trLower Türkçe I/İ harflerini doğru küçültür', () {
    expect(trLower('Aynı Yıl, KM'), 'aynı yıl, km');
    expect(trLower('IŞIK İLAN'), 'ışık ilan');
  });
}
