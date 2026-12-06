import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/widgets/buyer_checklist.dart';

// Sunucunun gönderdiği biçim (src/lib/buyer-checklist.ts); metinler gerçek kurallardan.
final _raw = [
  {
    'id': 'degisen-neden',
    'who': 'satici',
    'text': 'Değişen parça (Motor Kaputu) neden değişti? Takılan parça orijinal mi, çıkma ya da yan sanayi mi?',
    'why': 'İlanda: 1 değişen, 2 boyalı',
  },
  {
    'id': 'degisen-eksper',
    'who': 'eksper',
    'text': 'Değişen parçaların bağlantı noktalarında (şasi uçları, podye, direkler) kaynak ya da düzeltme izi olup olmadığına baktır.',
    'why': 'İlanda: 1 değişen, 2 boyalı',
  },
  {
    'id': 'tramer-sorgu',
    'who': 'kendin',
    'text': 'Plaka ya da şasi numarasıyla hasar kaydı (tramer) sorgula; tutarı ve tarihleri satıcının söyledikleriyle karşılaştır.',
    'why': 'Açıklamada: tramer 49.564 TL.',
  },
  {'id': 'bos', 'who': 'satici', 'text': '', 'why': ''},
];

Future<void> _pump(WidgetTester tester, double width, double textScale, {bool forceDark = false, bool header = true}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 1400);
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      theme: ThemeData.dark(),
      home: MediaQuery(
        data: MediaQueryData(size: Size(width, 1400), textScaler: TextScaler.linear(textScale)),
        child: Scaffold(
          body: ListView(
            padding: const EdgeInsets.all(16),
            children: [BuyerChecklist(items: ChecklistItem.listFrom(_raw), showHeader: header, forceDark: forceDark)],
          ),
        ),
      ),
    ),
  );
}

void main() {
  test('sunucu listesi okunur, boş madde atlanır', () {
    final items = ChecklistItem.listFrom(_raw);
    expect(items.map((i) => i.id), ['degisen-neden', 'degisen-eksper', 'tramer-sorgu']);
    expect(ChecklistItem.listFrom(null), isEmpty);
  });

  testWidgets('320 px ve 1.0x yazıda taşmaz; gruplar ve neden satırları görünür', (tester) async {
    await _pump(tester, 320, 1.0);
    expect(tester.takeException(), isNull);
    expect(find.text('Satıcıya ve eksperde sorulacaklar'), findsOneWidget);
    expect(find.text('SATICIYA SOR'), findsOneWidget);
    expect(find.text('EKSPERDE KONTROL ETTİR'), findsOneWidget);
    expect(find.text('KENDİN KONTROL ET'), findsOneWidget);
    expect(find.textContaining('Motor Kaputu'), findsOneWidget);
    expect(find.text('Açıklamada: tramer 49.564 TL.'), findsOneWidget);
  });

  testWidgets('393 px ve 1.3x büyütülmüş yazıda taşmaz', (tester) async {
    await _pump(tester, 393, 1.3);
    expect(tester.takeException(), isNull);
  });

  testWidgets('rapor içinde başlıksız ve koyu zeminde 320 px / 1.3x taşmaz', (tester) async {
    await _pump(tester, 320, 1.3, forceDark: true, header: false);
    expect(tester.takeException(), isNull);
    expect(find.text('Satıcıya ve eksperde sorulacaklar'), findsNothing);
    expect(find.text('SATICIYA SOR'), findsOneWidget);
  });

  testWidgets('madde yoksa hiçbir şey çizilmez', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: BuyerChecklist(items: []))));
    expect(find.byType(Text), findsNothing);
  });
}
