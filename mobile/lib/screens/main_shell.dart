import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:otopiyasa/screens/analytics_screen.dart';
import 'package:otopiyasa/screens/assistant_screen.dart';
import 'package:otopiyasa/screens/compare_screen.dart';
import 'package:otopiyasa/screens/deger_kaybi_screen.dart';
import 'package:otopiyasa/screens/favorites_screen.dart';
import 'package:otopiyasa/screens/home_screen.dart';
import 'package:otopiyasa/screens/map_screen.dart';
import 'package:otopiyasa/screens/more_screen.dart';
import 'package:otopiyasa/screens/nearby_screen.dart';
import 'package:otopiyasa/screens/predict_screen.dart';
import 'package:otopiyasa/screens/radar_screen.dart';
import 'package:otopiyasa/screens/sell_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/shell_tabs.dart';
import 'package:otopiyasa/widgets/app_bottom_nav.dart';
import 'package:otopiyasa/widgets/tools_sheet.dart';

/// Uygulamanın iskeleti. Alt çubukta Keşfet, Karşılaştır, Favoriler ve Hesap; ortadaki "Araçlar" düğmesinden tahmin, değer kaybı,
/// analiz, harita, yakınımdaki ilanlar, radar, asistan ve ilan verme açılır. Sekmeler ilk açıldıklarında kurulur (analiz gibi ağır
/// sekmeler, kullanıcı hiç açmadan veri indirmesin) ve sonra durumlarını korur.
class MainShell extends StatefulWidget {
  const MainShell({super.key});

  @override
  State<MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<MainShell> {
  int _index = 0;
  final Set<int> _opened = {0};
  // Karşılaştırma listesi başka ekranlardan değişir (ilandan "karşılaştırmaya ekle"); sekmeye her girişte yeniden kurulur.
  int _compareVersion = 0;

  @override
  void initState() {
    super.initState();
    ShellTabs.request.addListener(_onTabRequest);
  }

  @override
  void dispose() {
    ShellTabs.request.removeListener(_onTabRequest);
    super.dispose();
  }

  /// Başka bir ekran sekme istediyse (ör. karşılaştırmadaki boş kutu Keşfet'e götürür) o sekmeye geçilir.
  void _onTabRequest() {
    final index = ShellTabs.request.value;
    if (index == null) return;
    ShellTabs.request.value = null;
    _select(index);
  }

  /// Alt çubuktaki dört sekmenin yığındaki yerleri.
  static const _barTabs = [ShellTabs.discover, _compare, _favorites, _account];
  static const _favorites = 1, _depreciation = 2, _compare = 3, _predict = 4, _analytics = 5, _account = 6;
  static const _tabCount = 7;

  static const _barItems = <AppNavItem>[
    (icon: Icons.explore_outlined, selected: Icons.explore, label: 'Keşfet'),
    (icon: Icons.compare_arrows_rounded, selected: Icons.compare_arrows_rounded, label: 'Karşılaştır'),
    (icon: Icons.favorite_border_rounded, selected: Icons.favorite_rounded, label: 'Favoriler'),
    (icon: Icons.person_outline_rounded, selected: Icons.person_rounded, label: 'Hesap'),
  ];

  /// Sekme olarak açılan araçlar: açıkken ortadaki düğme bunların adını gösterir.
  static const _toolTabs = <int, AppNavItem>{
    _predict: (icon: Icons.calculate_outlined, selected: Icons.calculate, label: 'Tahmin'),
    _depreciation: (icon: Icons.trending_down, selected: Icons.trending_down, label: 'Değer kaybı'),
    _analytics: (icon: Icons.insights_outlined, selected: Icons.insights, label: 'Analiz'),
  };

  void _openTools() {
    void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen));
    // Radar ve ilan verme hesap ister; girişsiz kullanıcı önce giriş ekranını görür.
    void pushMember(Widget screen) => ApiService().isLoggedIn ? push(screen) : Navigator.of(context).pushNamed('/login');
    showToolsSheet(context, [
      (icon: Icons.calculate_outlined, title: 'Fiyat tahmini', note: 'Aracının değerini hesapla', onTap: () => _select(_predict)),
      (icon: Icons.trending_down, title: 'Değer kaybı', note: 'Yaş, kilometre ve hasarın etkisi', onTap: () => _select(_depreciation)),
      (icon: Icons.insights_outlined, title: 'Piyasa analizi', note: 'Marka, yıl ve yakıta göre fiyatlar', onTap: () => _select(_analytics)),
      (icon: Icons.map_outlined, title: 'Harita', note: 'İl il, ilçe ilçe ilanlar', onTap: () => push(const MapScreen())),
      (icon: Icons.near_me_outlined, title: 'Yakınımdakiler', note: 'Konumuna en yakın ilanlar', onTap: () => push(const NearbyScreen())),
      (icon: Icons.radar, title: 'Radar', note: 'Aradığın araç gelince haber ver', onTap: () => pushMember(const RadarScreen())),
      (icon: Icons.auto_awesome_outlined, title: 'Asistan', note: 'Araç ve fiyat hakkında soru sor', onTap: () => push(const AssistantScreen())),
      (icon: Icons.add_circle_outline, title: 'İlan ver', note: 'Aracını ücretsiz yayınla', onTap: () => pushMember(const SellScreen())),
    ]);
  }

  Widget _build(int i) {
    switch (i) {
      case ShellTabs.discover:
        return const HomeScreen();
      case _favorites:
        return const FavoritesScreen();
      case _depreciation:
        return const DegerKaybiScreen();
      case _compare:
        return const CompareScreen();
      case _predict:
        return const PredictScreen();
      case _analytics:
        return const AnalyticsScreen();
      default:
        return const MoreScreen();
    }
  }

  void _select(int i) {
    if (i == _index) return;
    HapticFeedback.selectionClick();
    setState(() {
      _index = i;
      _opened.add(i);
      if (i == _compare) _compareVersion++;
    });
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      // Geri tuşu önce Keşfet'e döner, Keşfet'teyken uygulamadan çıkar.
      canPop: _index == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _select(0);
      },
      child: Scaffold(
        body: IndexedStack(
          index: _index,
          children: [
            for (var i = 0; i < _tabCount; i++)
              _opened.contains(i) ? KeyedSubtree(key: ValueKey(i == _compare ? 'cmp$_compareVersion' : 'tab$i'), child: _build(i)) : const SizedBox.shrink(),
          ],
        ),
        bottomNavigationBar: AppBottomNav(
          items: _barItems,
          selected: _barTabs.contains(_index) ? _barTabs.indexOf(_index) : null,
          activeTool: _toolTabs[_index],
          onSelected: (slot) => _select(_barTabs[slot]),
          onTools: _openTools,
        ),
      ),
    );
  }
}
