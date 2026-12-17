import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/models/damage_report.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/car_panel_map.dart';
import 'package:otopiyasa/widgets/damage_diagram.dart';

void main() {
  test('kurumsal kaynakların temiz yazımlarını orijinal sayar', () {
    for (final text in ['Boya/değişen yok', 'Boya/değişen yok (tüm parçalar orijinal)', 'Boyasız', 'Tamamı orjinal']) {
      final report = parseDamageReport(text);
      expect(report.level, DamageLevel.original, reason: text);
      expect(report.unknown, isFalse, reason: text);
    }
  });

  test('sayıları okur, bilinmeyeni ayırır', () {
    final report = parseDamageReport('1 değişen, 2 boyalı, 1 lokal boyalı');
    expect(report.changed, 1);
    expect(report.painted, 2);
    expect(report.localPainted, 1);
    expect(parseDamageReport('Belirtilmemiş').level, DamageLevel.unknown);
    expect(parseDamageReport('').level, DamageLevel.unknown);
  });

  // src/lib/car-panels.test.ts ile aynı tablo.
  test('parça adı şemada doğru yere düşer, yeri bilinmeyen tahmin edilmez', () {
    const table = <String, String?>{
      'Motor Kaputu': 'kaput',
      'Kaput': 'kaput',
      'Arka Kaput': 'bagaj',
      'Bagaj Kaputu': 'bagaj',
      'Bagaj Kapağı': 'bagaj',
      'Tavan': 'tavan',
      'Ön Tampon': 'on_tampon',
      'Arka Tampon': 'arka_tampon',
      'Sol Ön Çamurluk': 'sol_on_camurluk',
      'Sağ Arka Çamurluk': 'sag_arka_camurluk',
      'Sağ Ön Kapı': 'sag_on_kapi',
      'Sol Arkı Kapı': 'sol_arka_kapi',
      'Sol Önkapı': 'sol_on_kapi',
      'Sol Ayna': 'sol_ayna',
      'Sol Marşpiyel': null,
      'Sağ B Direği': null,
      'Ön Çamurluk': null,
      'Sol Kapı': null,
    };
    for (final e in table.entries) {
      expect(panelIdOf(e.key), e.value, reason: e.key);
    }
    expect(panelStateOf('Lokal Boyanmış'), PanelState.lokal);
    expect(panelStateOf('Boyanmış'), PanelState.boyali);
    expect(panelStateOf('Değişmiş'), PanelState.degisen);
    expect(panelStateOf('Orijinal'), PanelState.orijinal);
    expect(panelStateOf('Belirtilmemiş'), isNull);
  });

  test('çizim web ile aynı: 15 parça, etiket ucu kendi parçasının içinde, sağ taraf solun aynası', () {
    expect(carPanels, hasLength(15));
    for (final p in carPanels) {
      expect(p.path.contains(p.pin), isTrue, reason: p.id);
    }
    Rect box(String id) => carPanels.firstWhere((p) => p.id == id).path.getBounds();
    expect(box('sag_on_kapi').left, closeTo(340 - box('sol_on_kapi').right, 0.01));
    final web = File('../src/lib/car-panels.ts');
    if (web.existsSync()) {
      final dart = File('lib/widgets/car_panel_map.dart').readAsStringSync();
      for (final m in RegExp('"(M170[^"]+|M1[^"]+Z)"').allMatches(web.readAsStringSync())) {
        expect(dart, contains(m[1]));
      }
    }
  });

  test('etiketler kendi yanında, üst üste binmeden dizilir', () {
    final all = fitSideLabels({for (final p in carPanels) p.id: (name: p.id, state: PanelState.boyali)});
    expect(all.labels, hasLength(15));
    for (final side in [PanelSide.left, PanelSide.right]) {
      final ys = [for (final l in all.labels) if (l.side == side) l.y];
      for (var i = 1; i < ys.length; i++) {
        expect(ys[i] - ys[i - 1], greaterThanOrEqualTo(59.9));
      }
    }
    final one = fitSideLabels({'sol_arka_kapi': (name: 'Sol Arka Kapı', state: PanelState.degisen)}).labels.single;
    expect((one.side, one.y), (PanelSide.left, 226.0));
  });

  for (final (width, scale) in [(320.0, 1.0), (320.0, 1.5), (412.0, 1.0)]) {
    testWidgets('hasar kartı ${width.toInt()} dp, ${scale}x yazıda taşmaz; yeri bilinmeyen parça altta yazar', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(width, 1600);
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.light,
        home: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
            child: const Scaffold(
              body: SingleChildScrollView(
                padding: EdgeInsets.all(16),
                child: DamageDiagram(
                  paintChange: '2 değişen, 2 boyalı, 1 lokal boyalı',
                  damageFlag: true,
                  sourceSite: 'user',
                  damageParts: [
                    DamagePart(name: 'Bagaj Kaputu', state: 'Değişmiş'),
                    DamagePart(name: 'Sağ Arka Çamurluk', state: 'Değişmiş'),
                    DamagePart(name: 'Sol Ön Kapı', state: 'Boyanmış'),
                    DamagePart(name: 'Sol Marşpiyel', state: 'Lokal Boyanmış'),
                    DamagePart(name: 'Tavan', state: 'Orijinal'),
                  ],
                ),
              ),
            ),
          ),
        ),
      ));
      expect(tester.takeException(), isNull);
      expect(find.text('Bagaj Kaputu'), findsOneWidget);
      expect(find.text('Sol Marşpiyel'), findsOneWidget);
      expect(find.text('Tavan'), findsNothing);
      expect(find.textContaining('Özetteki 1 işlemli parçanın'), findsOneWidget);
    });
  }
}
