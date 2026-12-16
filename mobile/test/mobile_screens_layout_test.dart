import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:otopiyasa/screens/photo_viewer_screen.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/section_card.dart';

/// 16 Ara 2026 düzenlemeleri: bölüm kartı ve boş durum 320 px'te büyük yazıyla taşmaz; fotoğraf sayacı aydınlık temada
/// siyah zeminde okunur (temanın koyu başlık rengini alıyordu).
Future<void> _pump(WidgetTester tester, Widget child, {double scale = 1.0}) async {
  tester.view.physicalSize = const Size(320, 800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: AppTheme.light,
    home: Builder(
      builder: (context) => MediaQuery(
        data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)),
        child: child,
      ),
    ),
  ));
}

void main() {
  for (final scale in [1.0, 1.5]) {
    testWidgets('bölüm kartı ${scale}x yazıda 320 px\'e sığar', (tester) async {
      await _pump(
        tester,
        const Scaffold(
          body: SingleChildScrollView(
            padding: EdgeInsets.all(16),
            child: SectionCard(
              icon: Icons.photo_camera_outlined,
              title: 'Açıklama ve fotoğraflar',
              subtitle: 'En az 8 karakter; büyük harf, küçük harf, rakam ve özel karakter içermeli.',
              children: [TextField(decoration: InputDecoration(labelText: 'Açıklama'))],
            ),
          ),
        ),
        scale: scale,
      );
      expect(tester.takeException(), isNull);
      expect(find.text('Açıklama ve fotoğraflar'), findsOneWidget);
    });

    testWidgets('boş durum ${scale}x yazıda 320 px\'e sığar', (tester) async {
      await _pump(
        tester,
        Scaffold(
          body: SingleChildScrollView(
            child: EmptyState(
              icon: Icons.location_off_outlined,
              title: 'Yakındaki ilanlar açılamadı',
              message: 'Konum izni kapalı. Uygulama ayarlarında İzinler, Konum bölümünden izin verip geri dön.',
              actionLabel: 'Ayarları aç',
              onAction: () {},
            ),
          ),
        ),
        scale: scale,
      );
      expect(tester.takeException(), isNull);
      expect(find.text('Ayarları aç'), findsOneWidget);
    });
  }

  testWidgets('fotoğraf sayacı aydınlık temada beyaz yazılır', (tester) async {
    await _pump(tester, const PhotoViewerScreen(images: ['', '']));
    expect(tester.widget<Text>(find.text('1 / 2')).style?.color, Colors.white);
  });
}
