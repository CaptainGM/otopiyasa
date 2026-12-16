import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:latlong2/latlong.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/map_view.dart';
import 'package:otopiyasa/widgets/app_bottom_nav.dart';
import 'package:otopiyasa/widgets/map/map_filters.dart';
import 'package:otopiyasa/widgets/map/map_region_list.dart';
import 'package:otopiyasa/widgets/slide_toggle.dart';

const _tabs = <AppNavItem>[
  (icon: Icons.explore_outlined, selected: Icons.explore, label: 'Keşfet'),
  (icon: Icons.compare_arrows, selected: Icons.compare_arrows, label: 'Karşılaştır'),
  (icon: Icons.favorite_border, selected: Icons.favorite, label: 'Favoriler'),
  (icon: Icons.person_outline, selected: Icons.person, label: 'Hesap'),
];

/// 320 dp genişlik ve büyük yazı: alt menü, giriş anahtarı ve harita listesi taşmadan çizilir.
Future<void> _pump(WidgetTester tester, Widget child, {double scale = 1}) async {
  tester.view.physicalSize = const Size(320, 700);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: AppTheme.dark,
    home: Builder(builder: (context) => MediaQuery(data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale)), child: Scaffold(body: child))),
  ));
}

void main() {
  testWidgets('alt menü: ortadaki düğme araçları açar, açık aracın adını gösterir', (tester) async {
    final tapped = <Object>[];
    Widget nav({int? selected, AppNavItem? tool}) => Align(
          alignment: Alignment.bottomCenter,
          child: AppBottomNav(items: _tabs, selected: selected, onSelected: tapped.add, onTools: () => tapped.add('araçlar'), activeTool: tool),
        );
    await _pump(tester, nav(selected: 0), scale: 1.5);
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('Favoriler'));
    await tester.tap(find.text('Araçlar'));
    expect(tapped, [2, 'araçlar']);

    await _pump(tester, nav(tool: (icon: Icons.insights_outlined, selected: Icons.insights, label: 'Analiz')));
    await tester.pumpAndSettle();
    expect(find.text('Analiz'), findsOneWidget);
    expect(find.text('Araçlar'), findsNothing);
  });

  testWidgets('giriş anahtarında tik işareti yok, dokununca seçim değişir', (tester) async {
    var value = 'giris';
    await _pump(
      tester,
      StatefulBuilder(
        builder: (context, setState) => SlideToggle<String>(
          options: const [(value: 'giris', label: 'Giriş yap'), (value: 'kayit', label: 'Kayıt ol')],
          value: value,
          onChanged: (v) => setState(() => value = v),
        ),
      ),
      scale: 1.5,
    );
    expect(find.byIcon(Icons.check), findsNothing);
    await tester.tap(find.text('Kayıt ol'));
    await tester.pumpAndSettle();
    expect(value, 'kayit');
    expect(tester.takeException(), isNull);
  });

  group('harita listesi', () {
    MapCluster c(String city, String district, int count) =>
        MapCluster(key: '$city|$district', city: city, district: district, point: const LatLng(0, 0), count: count, minPrice: 90000);
    final clusters = [c('İstanbul', 'Şişli', 1200), c('İstanbul', '', 40), c('Iğdır', 'Merkez', 12)];

    Future<List<Object>> show(WidgetTester tester, {String? city, MapFilters filters = const MapFilters(), double scale = 1}) async {
      final events = <Object>[];
      await _pump(
        tester,
        MapRegionList(
          controller: ScrollController(),
          clusters: clusters,
          city: city,
          loading: false,
          error: null,
          filters: filters,
          onFilters: events.add,
          onRetry: () {},
          onCity: events.add,
          onDistrict: events.add,
          onWholeCity: events.add,
          onSearch: () {},
        ),
        scale: scale,
      );
      return events;
    }

    testWidgets('iller toplamıyla görünür, Türkçe harfle aranır', (tester) async {
      final events = await show(tester, scale: 1.5);
      expect(tester.takeException(), isNull);
      expect(find.text('2 ilde 1.252 ilan'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'ığ');
      await tester.pump();
      expect(find.text('İstanbul'), findsNothing);
      await tester.tap(find.text('Iğdır'));
      expect(events, ['Iğdır']);
    });

    testWidgets('il seçilince ilçeleri ve bütün ili açar', (tester) async {
      final events = await show(tester, city: 'İstanbul');
      expect(find.text('1.240 ilan, en düşük 90.000 ₺'), findsOneWidget);
      expect(find.text('İlçesi belirtilmemiş'), findsOneWidget);
      await tester.tap(find.text('Şişli'));
      await tester.tap(find.text('İlanları listele'));
      expect((events.first as MapCluster).key, 'İstanbul|Şişli');
      expect((events.last as CityTotal).count, 1240);
    });

    testWidgets('açık süzgeç dokununca kalkar, markayla birlikte modeli de gider', (tester) async {
      final events = await show(tester, filters: const MapFilters(brand: 'Fiat', model: 'Egea', maxPrice: 900000));
      expect(find.text('En çok 900.000 ₺'), findsOneWidget);
      await tester.tap(find.text('Fiat'));
      expect((events.single as MapFilters).params, {'maxPrice': '900000'});
    });
  });
}
