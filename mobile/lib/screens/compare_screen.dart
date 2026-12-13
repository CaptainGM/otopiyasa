import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/models/damage_report.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/services/shell_tabs.dart';
import 'package:otopiyasa/utils/fit_words.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/tr_text.dart';
import 'package:otopiyasa/widgets/compare_add_slot.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/listing_image.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Karşılaştırma listesi — cihazda saklanır (web'de de localStorage'da).
/// Giriş gerektirmez, bu yüzden sunucuda tutulmuyor.
class CompareStore {
  static const _key = 'compare_ids';
  static const maxItems = 4;

  static Future<List<String>> ids() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getStringList(_key) ?? [];
  }

  static Future<bool> contains(String carId) async => (await ids()).contains(carId);

  /// Ekli değilse ekler, ekliyse çıkarır. Yeni durumu (ekli mi) döner.
  static Future<bool> toggle(String carId) async {
    final prefs = await SharedPreferences.getInstance();
    final list = prefs.getStringList(_key) ?? [];
    final wasThere = list.remove(carId);
    if (!wasThere) {
      if (list.length >= maxItems) return false; // sınır dolu
      list.add(carId);
    }
    await prefs.setStringList(_key, list);
    return !wasThere;
  }

  static Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
  }
}

/// Tablodaki bir satır: kısa etiket, her araç için metin ve satırın vurgulanan sütunları.
class _CompareRow {
  const _CompareRow(
    this.label,
    this.values, {
    this.best = const {},
    this.worst = const {},
    this.warn = const {},
    this.isHeader = false,
    this.isBoolean = false,
    this.boolValues = const [],
    this.statuses = const [],
    this.shares = const [],
  });

  final String label;
  final List<String> values;

  /// En avantajlı değerin sütun numaraları (yeşil zemin).
  final Set<int> best;

  /// En dezavantajlı değerler (kırmızımsı yazı); yalnızca 3+ araçta ve sayısal satırlarda.
  final Set<int> worst;

  /// Dikkat çeken değerler (kırmızı, ör. hasar kaydı).
  final Set<int> warn;

  final bool isHeader;
  final bool isBoolean;
  final List<bool> boolValues;

  /// Donanım satırlarında her araç için 'var' | 'yok' (ilanda yazıyor), 'tahmin-var' | 'tahmin-yok' (paket payı ya da kural),
  /// 'ai-var' | 'ai-yok' (AI tahmini), 'bilinmiyor' ("Yok" değildir).
  final List<String> statuses;

  /// Donanım satırlarında aynı paketteki ilanların bu donanımı yazma payı (yalnızca dayanak paket payıysa; yoksa null).
  final List<double?> shares;

  /// Bütün araçlarda aynı mı? ("Sadece farkları göster" bunları gizler.)
  bool get allSame {
    if (isHeader) return false;
    if (isBoolean) {
      if (statuses.isNotEmpty) return statuses.toSet().length <= 1;
      return boolValues.toSet().length <= 1;
    }
    return values.toSet().length <= 1;
  }
}

/// Tüm kaynaklar gösterilir; doğrulanmamış (katalog/türetilmiş) değerler "~" ile işaretlenir, gizlenmez. Kesinlik alan
/// bazındadır (utils/certainty.dart): ilanın kendi değeri, eşdeğer ilanlardan doldurulan ve marka resmi verisi düz yazılır.
TechnicalSpecs? _specsOf(CarListing c) => c.technicalSpecs;
bool _isCertainSpec(CarListing c, String field) => c.technicalSpecs?.isCertain(field) ?? false;

EquipmentItem _equipmentItem(CarListing c, String categoryId, String itemId) {
  final category = c.equipmentCategories.firstWhere(
    (ct) => ct.id == categoryId,
    orElse: () => const EquipmentCategory(id: '', title: '', items: []),
  );
  return category.items.firstWhere(
    (i) => i.id == itemId,
    orElse: () => const EquipmentItem(id: '', name: '', present: false),
  );
}

/// Motorun durumu: 'var' | 'yok' (ilanda yazıyor ya da yasal zorunlu, kesin), 'tahmin-var' | 'tahmin-yok' (aynı paketteki
/// ilanların payı ya da kural), 'bilinmiyor'. Eski yanıtta status/source yoksa present'a bakılır ve düz gösterilir.
String _equipmentStatus(CarListing c, String categoryId, String itemId) {
  final found = _equipmentItem(c, categoryId, itemId);
  final status = found.status ?? (found.present ? 'var' : 'yok');
  if (status == 'bilinmiyor' || !found.isEstimate) return status;
  return 'tahmin-$status';
}

/// KARŞILAŞTIRMA — web'deki `/compare` sayfasının mobil karşılığı.
///
/// 4 araç kaydırmadan aynı ekrana sığar: sütunlar ekran genişliğine bölünür, değerler kısa tutulur
/// (etiketler kısa, sayılar birimsiz, uzun tek kelimeler küçülür). Soldaki satır adları ve araç
/// başlıkları kaydırınca da görünür kalır. En iyi değer yeşil zeminle, en kötüsü kırmızımsı yazıyla
/// işaretlenir; "Sadece farklı olanlar" düğmesi herkeste aynı olan satırları gizler. Fotoğrafa ya da
/// başlığa dokunmak ilana götürür.
class CompareScreen extends StatefulWidget {
  const CompareScreen({super.key});

  @override
  State<CompareScreen> createState() => _CompareScreenState();
}

class _CompareScreenState extends State<CompareScreen> {
  static const _labelWidth = 72.0;
  static const _pagePadding = 8.0;
  static const _rowHeight = 44.0;
  static const _accent = Color(0xFFF5B942);

  /// Vurgu yazısı temaya göre: aydınlık temada açık amber beyaz zeminde okunmuyordu.
  Color get _accentText => Theme.of(context).brightness == Brightness.dark ? _accent : AppTheme.accentTextFor(Brightness.light);

  final _api = ApiService();
  final _money = NumberFormat.decimalPattern('tr_TR');

  List<CarListing> _cars = [];
  bool _loading = true;
  String? _error;

  String? _aiSummary;
  bool _aiLoading = false;
  bool _aiExpanded = false;
  bool _diffOnly = false;

  // Donanım kural motorunun "bilinmiyor" bıraktığı öğeler için AI tahmini (carId -> itemId -> present). Sunucuda araç
  // başına önbelleklenir; tablo önce "…" ile, birkaç saniye sonra doldurularak render olur.
  Map<String, Map<String, bool>> _aiEquip = {};
  bool _aiEquipDone = false;

  // Aşağı kaydırınca fotoğraflar görünmez olur; o zaman üstte yapışan isim şeridi çıkar.
  final _vScroll = ScrollController();
  final _tableKey = GlobalKey();
  bool _showStrip = false;

  @override
  void initState() {
    super.initState();
    _vScroll.addListener(_updateStrip);
    _load();
  }

  @override
  void dispose() {
    _vScroll.dispose();
    super.dispose();
  }

  void _updateStrip() {
    final box = _tableKey.currentContext?.findRenderObject();
    if (box is! RenderBox || !box.attached) return;
    final top = box.localToGlobal(Offset.zero).dy;
    final limit = MediaQuery.of(context).padding.top + kToolbarHeight;
    // Tablonun üst kenarı gövdenin üstüne çıktıysa fotoğraflar kısmen gizlenmiştir: isim şeridi çıkar.
    final show = top < limit - 24;
    if (show != _showStrip) setState(() => _showStrip = show);
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final ids = await CompareStore.ids();
      if (ids.isEmpty) {
        setState(() {
          _cars = [];
          _loading = false;
        });
        return;
      }
      final cars = await _api.compareCars(ids);
      if (!mounted) return;
      setState(() {
        _cars = cars;
        _loading = false;
      });
      if (cars.length >= 2) {
        _loadAiSummary(cars.map((c) => c.id).toList());
      } else {
        setState(() => _aiSummary = null);
      }
      if (cars.isNotEmpty) _loadAiEquipment(cars.map((c) => c.id).toList());
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _loadAiSummary(List<String> ids) async {
    setState(() {
      _aiLoading = true;
      _aiSummary = null;
    });
    final summary = await _api.compareSummary(ids).catchError((_) => null);
    if (!mounted) return;
    setState(() {
      _aiSummary = summary;
      _aiLoading = false;
    });
  }

  /// Kural motoru "bilinmiyor" derse AI tahminine bakar: 'ai-var' | 'ai-yok' döner (soluk renkle gösterilir, "Var"/"Yok"
  /// ile karıştırılmaz). AI de bilmiyorsa (henüz yanıt gelmedi ya da bu öğe için tahmin yok) 'bilinmiyor' kalır.
  String _equipmentStatusWithAi(CarListing c, String categoryId, String itemId) {
    final ruleStatus = _equipmentStatus(c, categoryId, itemId);
    if (ruleStatus != 'bilinmiyor') return ruleStatus;
    final guess = _aiEquip[c.id]?[itemId];
    if (guess == null) return 'bilinmiyor';
    return guess ? 'ai-var' : 'ai-yok';
  }

  Future<void> _loadAiEquipment(List<String> ids) async {
    setState(() => _aiEquipDone = false);
    final guesses = await _api.compareEquipmentAi(ids).catchError((_) => <String, Map<String, bool>>{});
    if (!mounted) return;
    setState(() {
      _aiEquip = guesses;
      _aiEquipDone = true;
    });
  }

  Future<void> _remove(CarListing car) async {
    await CompareStore.toggle(car.id);
    _load();
  }

  void _openCar(CarListing car) {
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => DetailScreen(carId: car.id, initialCar: car)),
    );
  }

  /// Boş kutu Keşfet'e götürür: araç ilan kartlarından eklenir. Karşılaştırma bir ilan detayından açıldıysa yığın
  /// kök ekrana (ana kabuk) kadar kapanır; sonra Keşfet sekmesi açılır.
  void _goToDiscover() {
    Navigator.of(context).popUntil((route) => route.isFirst);
    ShellTabs.request.value = ShellTabs.discover;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(_cars.length >= 2 ? 'Karşılaştır (${_cars.length} araç)' : 'Karşılaştır'),
        actions: [
          if (_cars.isNotEmpty)
            IconButton(
              tooltip: 'Listeyi temizle',
              icon: const Icon(Icons.delete_sweep_outlined),
              onPressed: () async {
                await CompareStore.clear();
                _load();
              },
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(_error!)))
              : _cars.isEmpty
                  ? Center(
                      child: SingleChildScrollView(
                        child: EmptyState(
                          icon: Icons.compare_arrows_rounded,
                          title: 'Karşılaştırma listen boş',
                          message: 'İlan sayfasındaki "Karşılaştır" düğmesiyle en fazla ${CompareStore.maxItems} araç ekle; '
                              'fiyat, donanım, hasar ve piyasadaki yeri yan yana gelsin.',
                          actionLabel: 'İlanlara göz at',
                          actionIcon: Icons.explore_outlined,
                          onAction: _goToDiscover,
                        ),
                      ),
                    )
                  : Stack(
                      children: [
                        ListView(
                          controller: _vScroll,
                          padding: const EdgeInsets.fromLTRB(_pagePadding, 8, _pagePadding, 24),
                          children: [
                            if (_cars.length >= 2) _aiSummaryCard(),
                            if (_cars.length >= 2) _diffToggle(),
                            _table(),
                            // Tek araçta bu yazı gereksiz: sağdaki kutu zaten "bir araç daha ekle" diyor.
                            if (_cars.length >= 2)
                              Padding(
                                padding: EdgeInsets.symmetric(vertical: 12),
                                child: Text(
                                  'Yeşil zemin o satırda en avantajlı olanı gösterir. '
                                  'Teknik verilerde düz değer kesindir: ilanın kendisinde, aynı marka, model ve motordaki başka ilanlarda ya da marka resmi sitesinde yazar; ~ doğrulanmamış tahmindir. '
                                  'Beygir kaynakta aralık verildiyse aralık gösterilir (101–125 HP). '
                                  'Donanımda düz Var/Yok ilanın kendi açıklamasından ya da yasal zorunluluktan gelir (2016 ve sonrası otomobilde ESP ve lastik basınç uyarısı). ~Var %62: ilanda yazmıyor ama aynı paketteki (aynı motor ve donanım paketi, model yılı ±1) ilanların %62\'si yazıyor. Diğer soluk ~Var/~Yok paket adı ya da model yılı kuralından veya AI\'nın o paket ve yıla göre tahmininden gelir, doğrulanmamıştır. "–" bilinmeyendir. '
                                  'Fotoğrafa dokunarak ilana gidebilirsin.',
                                  style: TextStyle(fontSize: 12, color: AppColors.of(context).muted),
                                  textAlign: TextAlign.center,
                                ),
                              ),
                          ],
                        ),
                        if (_showStrip) Positioned(top: 0, left: 0, right: 0, child: _stickyStrip()),
                      ],
                    ),
    );
  }

  /// Model yanıtındaki **kalın** işaretlerini gerçek kalın yazıya çevirir (ham yıldız görünmesin).
  List<InlineSpan> _summarySpans(String text) {
    final spans = <InlineSpan>[];
    final bold = RegExp(r'\*\*([^*]+)\*\*');
    var last = 0;
    for (final m in bold.allMatches(text)) {
      if (m.start > last) spans.add(TextSpan(text: text.substring(last, m.start).replaceAll('*', '')));
      spans.add(TextSpan(
        text: m.group(1),
        style: TextStyle(fontWeight: FontWeight.w700, color: _accentText),
      ));
      last = m.end;
    }
    if (last < text.length) spans.add(TextSpan(text: text.substring(last).replaceAll('*', '')));
    return spans;
  }

  /// Kısa görünür (4 satır), dokununca tamamı açılır: tablo ekranın üstünde kalsın, yazı yine büyük okunsun.
  Widget _aiSummaryCard() {
    if (!_aiLoading && (_aiSummary == null || _aiSummary!.isEmpty)) return const SizedBox.shrink();
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: Color(0x4DF5B942)),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: _aiLoading ? null : () => setState(() => _aiExpanded = !_aiExpanded),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('AI Önerisi', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: _accentText)),
              const SizedBox(height: 8),
              if (_aiLoading)
                Row(
                  children: [
                    SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
                    SizedBox(width: 10),
                    Text('Araçlar analiz ediliyor…', style: TextStyle(fontSize: 14, color: AppColors.of(context).muted)),
                  ],
                )
              else ...[
                Text.rich(
                  TextSpan(children: _summarySpans(_aiSummary ?? '')),
                  maxLines: _aiExpanded ? null : 4,
                  overflow: _aiExpanded ? TextOverflow.visible : TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 15.5, height: 1.5),
                ),
                Align(
                  alignment: Alignment.centerRight,
                  child: Text(
                    _aiExpanded ? 'Daha az göster ▲' : 'Devamını oku ▼',
                    style: TextStyle(fontSize: 12.5, color: _accentText, fontWeight: FontWeight.w600),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _diffToggle() {
    return Align(
      alignment: Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: FilterChip(
          label: const Text('Sadece farklı olanlar'),
          selected: _diffOnly,
          onSelected: (v) => setState(() => _diffOnly = v),
        ),
      ),
    );
  }

  Set<int> _extremes(List<num> input, {required bool lowest}) {
    // Çağıran List<int> verir; reduce'un (num, num) kapanışı çalışma anında uymaz, o yüzden List<num>'a kopyalanır.
    final values = List<num>.of(input);
    if (values.toSet().length <= 1) return {};
    final target = lowest ? values.reduce((a, b) => a < b ? a : b) : values.reduce((a, b) => a > b ? a : b);
    return {
      for (var i = 0; i < values.length; i++)
        if (values[i] == target) i,
    };
  }

  String _text(String value) => value.trim().isEmpty ? '-' : value.trim();

  /// Çekiş bilgisi kaynaktan "Önden Çekiş", "Arkadan İtiş", "4 Çeker (4WD)" gibi uzun yazılıyor.
  String _drivetrain(String raw) {
    final v = raw.toLowerCase();
    if (v.trim().isEmpty) return '-';
    if (v.contains('4x4') || v.contains('4wd') || v.contains('awd') || v.contains('dört') || v.contains('4 çeker')) return '4x4';
    if (v.contains('ön')) return 'Önden';
    if (v.contains('arka')) return 'Arkadan';
    return raw.trim();
  }

  List<_CompareRow> _rows() {
    final n = _cars.length;
    // Sayısal satırlarda en iyi/en kötü; 2 araçta "en kötü" zaten diğeri, ayrıca işaretlenmez.
    Set<int> worst(List<num> v, {required bool highest}) => n >= 3 ? _extremes(v, lowest: !highest) : {};

    String lastCheck(CarListing c) {
      final checked = c.lastVerifiedAt ?? c.createdAt;
      if (c.sourceSite == 'user' || !c.isActive || checked == null) return '-';
      return relativeTimeTr(checked);
    }

    final prices = [for (final c in _cars) c.price];
    final mileages = [for (final c in _cars) c.mileage];
    final years = [for (final c in _cars) c.year];

    final result = <_CompareRow>[];

    // --- BÖLÜM 1: GENEL BİLGİLER ---
    result.add(_CompareRow('📌 GENEL', [for (var i = 0; i < n; i++) ''], isHeader: true));
    result.addAll([
      _CompareRow('Fiyat ₺', [for (final c in _cars) _money.format(c.price)],
          best: _extremes(prices, lowest: true), worst: worst(prices, highest: true)),
      // İlan sayfasındaki adil değerle aynı sayı (model yılı, km, hasar derecesi, paket; bkz. src/lib/market-fair.ts).
      _CompareRow('Adil değer', [
        for (final c in _cars)
          c.fairPrice != null && c.fairPrice! > 0
              ? '${_money.format(c.fairPrice)}${c.fairSample != null && c.fairSample! > 0 ? ' · ${c.fairSample} emsal' : ''}'
              : 'Hesaplanmadı',
      ]),
      // Benzer ilanların medyanı (aynı paket/motor, yakın yıl ve km, aynı hasar durumu); web karşılaştırmasıyla aynı. Eskiden
      // aynı marka/model/yılın ham ortalamasıydı (km, hasar ve donanım farkı gözetmeden); o yalnız yedek.
      _CompareRow('Benzer ilan medyanı', [
        for (final c in _cars)
          c.similarPrice != null
              ? '${_money.format(c.similarPrice!.median)} · ${c.similarPrice!.n} ilan'
                  '${c.similarPrice!.label.isNotEmpty ? ' (${trLower(c.similarPrice!.label)})' : ''}'
              : c.marketAvgPrice != null && c.marketAvgPrice! > 0 && (c.marketListingCount ?? 0) >= 3
                  ? '${_money.format(c.marketAvgPrice)} · ${c.marketListingCount} ilan (aynı marka/model/yıl ortalaması)'
                  : 'Yeterli benzer ilan yok',
      ]),
      _CompareRow('Yıl', [for (final c in _cars) c.year.toString()],
          best: _extremes(years, lowest: false), worst: worst(years, highest: false)),
      _CompareRow('Km', [for (final c in _cars) _money.format(c.mileage)],
          best: _extremes(mileages, lowest: true), worst: worst(mileages, highest: true)),
      _CompareRow('Yakıt', [for (final c in _cars) _text(c.fuelType)]),
      _CompareRow('Vites', [for (final c in _cars) _text(c.transmission)]),
      _CompareRow('Kasa', [for (final c in _cars) _text(c.bodyType)]),
      _CompareRow('Renk', [for (final c in _cars) _text(c.color)]),
      _CompareRow('Motor', [for (final c in _cars) c.engineSize != null ? '${c.engineSize} L' : '-']),
      // Kaynak beygiri aralık verdiyse aralık yazılır ("101–125 HP"); tam sayı uydurulmaz (web ile aynı).
      _CompareRow('Güç', [for (final c in _cars) c.horsepowerLabel ?? '-']),
      _CompareRow('Çekiş', [for (final c in _cars) _drivetrain(c.drivetrain)]),
      _CompareRow('Tüketim', [for (final c in _cars) _text(c.avgFuelConsumption)]),
      _CompareRow('Şehir', [for (final c in _cars) _text(c.city)]),
      _CompareRow('İlan tarihi', [for (final c in _cars) _text(c.listingDate)]),
      _CompareRow('Son kontrol', [for (final c in _cars) lastCheck(c)]),
      // Hasar kaydının anlamı kaynağa göre değişir (bir kaynakta ağır hasar, kurumsal kaynaklarda her tramer kaydı).
      _CompareRow('Hasar kaydı', [
        for (final c in _cars)
          damageRecordLabel(c.damageFlag, c.sourceSite).isEmpty ? 'Belirtilmemiş' : damageRecordLabel(c.damageFlag, c.sourceSite)
      ], warn: {
        for (var i = 0; i < n; i++)
          if (_cars[i].damageFlag) i
      }),
      // İlan sayfasındaki hasar şemasıyla aynı kaynak: kaynağın özeti, boşsa ya da işaretlenmemişse açıklamadan okunan.
      _CompareRow('Boya / değişen', [for (final c in _cars) paintSummaryText(c.effectivePaintChange)]),
    ]);

    // --- BÖLÜM 2: TEKNİK VERİLER ---
    // Doğrulanmamış (katalog/türetilmiş) değerler "~" ile işaretlenir ama gösterilir; "en iyi/en kötü" yarışına girmez
    // (sentinel değerle dışarıda bırakılır), çünkü doğruluğu garanti edilmiyor. Kesinlik alan bazında.
    final hasAnyTech = _cars.any((c) => _specsOf(c) != null);
    if (hasAnyTech) {
      String mark(CarListing c, String field, String text) => _isCertainSpec(c, field) ? text : '~$text';
      final accs = [for (final c in _cars) _isCertainSpec(c, 'acceleration') ? (_specsOf(c)?.acceleration ?? 99.0) : 99.0];
      final speeds = [for (final c in _cars) _isCertainSpec(c, 'topSpeed') ? (_specsOf(c)?.topSpeed ?? 0) : 0];
      final torques = [for (final c in _cars) _isCertainSpec(c, 'torque') ? (_specsOf(c)?.torque ?? 0) : 0];
      final trunks = [for (final c in _cars) _isCertainSpec(c, 'trunkCapacity') ? (_specsOf(c)?.trunkCapacity ?? 0) : 0];

      result.add(_CompareRow('⚡ TEKNİK', [for (var i = 0; i < n; i++) ''], isHeader: true));
      result.addAll([
        _CompareRow(
          // Sözcük birleştirici (U+2060): dar etiket sütununda "km/" ile "s" ayrı satıra bölünmesin.
          '0-100 km/\u2060s',
          [for (final c in _cars) _specsOf(c)?.acceleration != null ? mark(c, 'acceleration', '${_specsOf(c)!.acceleration} sn') : '-'],
          best: _extremes(accs, lowest: true),
          worst: worst(accs, highest: true),
        ),
        _CompareRow(
          'Azami Hız',
          [for (final c in _cars) _specsOf(c)?.topSpeed != null ? mark(c, 'topSpeed', '${_specsOf(c)!.topSpeed} km/s') : '-'],
          best: _extremes(speeds, lowest: false),
          worst: worst(speeds, highest: false),
        ),
        _CompareRow(
          'Tork',
          [for (final c in _cars) _specsOf(c)?.torque != null ? mark(c, 'torque', '${_specsOf(c)!.torque} Nm') : '-'],
          best: _extremes(torques, lowest: false),
          worst: worst(torques, highest: false),
        ),
        _CompareRow(
          'Bagaj',
          [for (final c in _cars) _specsOf(c)?.trunkCapacity != null ? mark(c, 'trunkCapacity', '${_specsOf(c)!.trunkCapacity} L') : '-'],
          best: _extremes(trunks, lowest: false),
          worst: worst(trunks, highest: false),
        ),
        _CompareRow(
          'Depo/Bat.',
          [for (final c in _cars) _specsOf(c)?.fuelTank != null ? mark(c, 'fuelTank', _specsOf(c)!.fuelTank!) : '-'],
        ),
        _CompareRow(
          'Boş Ağırlık',
          [for (final c in _cars) _specsOf(c)?.curbWeight != null ? mark(c, 'curbWeight', '${_specsOf(c)!.curbWeight} kg') : '-'],
        ),
      ]);
    }

    // --- BÖLÜM 3: DONANIM MATRİSİ ---
    final templateCats = _cars.isNotEmpty ? _cars.first.equipmentCategories : <EquipmentCategory>[];
    for (final cat in templateCats) {
      String catTitle = cat.title;
      if (cat.id == 'safety') {
        catTitle = '🛡️ GÜVENLİK';
      } else if (cat.id == 'comfort') {
        catTitle = '🛋️ KONFOR';
      } else if (cat.id == 'exterior') {
        catTitle = '🚗 DIŞ DONANIM';
      } else if (cat.id == 'multimedia') {
        catTitle = '📱 MULTİMEDYA';
      }

      result.add(_CompareRow(catTitle, [for (var i = 0; i < n; i++) ''], isHeader: true));

      for (final item in cat.items) {
        final statuses = [for (final c in _cars) _equipmentStatusWithAi(c, cat.id, item.id)];
        result.add(
          _CompareRow(
            item.name,
            [for (final s in statuses) s.endsWith('var') ? 'Var' : (s.endsWith('yok') ? 'Yok' : 'Belirtilmemiş')],
            isBoolean: true,
            boolValues: [for (final s in statuses) s.endsWith('var')],
            statuses: statuses,
            shares: [
              for (final c in _cars)
                _equipmentItem(c, cat.id, item.id).source == 'paket' ? _equipmentItem(c, cat.id, item.id).packageShare : null
            ],
          ),
        );
      }
    }

    return result;
  }

  /// Tek araçta yanına boş "araç ekle" sütunu gelir; sütun genişliği iki araçlık düzenle aynı kalsın diye iki sayılır.
  int get _slotCount => _cars.length == 1 ? 2 : _cars.length;

  double _columnWidth(double tableWidth) => (tableWidth - _labelWidth) / _slotCount;

  String _shortName(CarListing c) {
    final name = [c.brand, c.model].where((e) => e.trim().isNotEmpty).join(' ');
    return name.isEmpty ? c.title : name;
  }

  /// Tablo aşağı kaydırılınca üstte kalan kısa araç adları (sütunlarla hizalı).
  Widget _stickyStrip() {
    final columnWidth = _columnWidth(MediaQuery.of(context).size.width - _pagePadding * 2);
    return Material(
      color: Theme.of(context).scaffoldBackgroundColor,
      elevation: 3,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(_pagePadding + _labelWidth, 0, _pagePadding, 0),
        child: Row(
          children: [
            for (final car in _cars)
              GestureDetector(
                onTap: () => _openCar(car),
                behavior: HitTestBehavior.opaque,
                // Ad sarar (kesilmez); şerit en uzun ada göre uzar, en az 40.
                child: ConstrainedBox(
                  constraints: BoxConstraints(minWidth: columnWidth, maxWidth: columnWidth, minHeight: 40),
                  child: Center(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
                      child: Text(
                        _shortName(car),
                        textAlign: TextAlign.center,
                        style: fitWordsStyle(
                          context,
                          _shortName(car),
                          TextStyle(fontWeight: FontWeight.w700, fontSize: 11, height: 1.15, color: _accentText),
                          columnWidth - 4,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            if (_cars.length == 1) SizedBox(width: columnWidth, height: 40),
          ],
        ),
      ),
    );
  }

  /// Tek kelimelik değerler ("Kahramanmaraş", "15.950.000") sütuna sığmazsa küçülür (sayı bölünmesin); çok kelimeli olanlar
  /// gerektiği kadar satıra sarar ve satır en uzun hücreye göre uzar. Hiçbir değer "…" ile kesilmez.
  Widget _cellText(String text, TextStyle style, double maxWidth) {
    if (!text.contains(' ')) {
      return FittedBox(fit: BoxFit.scaleDown, child: Text(text, maxLines: 1, style: style));
    }
    return Text(text, textAlign: TextAlign.center, style: fitWordsStyle(context, text, style.copyWith(height: 1.15), maxWidth));
  }

  Widget _table() {
    final allRows = _rows();
    List<_CompareRow> rows;
    if (_diffOnly && _cars.length >= 2) {
      final nonHeaderDiff = allRows.where((r) => !r.allSame).toList();
      final cleanRows = <_CompareRow>[];
      for (var i = 0; i < nonHeaderDiff.length; i++) {
        final current = nonHeaderDiff[i];
        if (current.isHeader) {
          final nextIsRow = i + 1 < nonHeaderDiff.length && !nonHeaderDiff[i + 1].isHeader;
          if (nextIsRow) cleanRows.add(current);
        } else {
          cleanRows.add(current);
        }
      }
      rows = cleanRows;
    } else {
      rows = allRows;
    }

    return LayoutBuilder(builder: (context, constraints) {
      final columnWidth = _columnWidth(constraints.maxWidth);
      final imageWidth = columnWidth - 6;
      final imageHeight = imageWidth * 0.72;
      final headerHeight = imageHeight + 4 + 30 + 6;
      // Şerit ve bölüm başlığı temadan: koyu temada grafit, aydınlıkta açık bej (eskiden sabit lacivert başlık + beyaz şerit).
      final isDark = Theme.of(context).brightness == Brightness.dark;
      final stripe = isDark ? Colors.white.withValues(alpha: 0.04) : Colors.black.withValues(alpha: 0.03);
      final headerBg = isDark ? AppColors.of(context).surface2 : AppTheme.bgSoftLight;
      final labelStyle = TextStyle(color: AppColors.of(context).muted, fontSize: 10.5, height: 1.15);
      // Hücre içi yatay boşluklar: dış 2 + iç 3 (her iki yanda).
      final valueTextWidth = columnWidth - 10;

      // Satır yüksekliği sabit değil: her satır en uzun hücresine göre uzar (Table), en az _rowHeight. Böylece hiçbir ad ya da
      // değer "…" ile kesilmez; sütun genişlikleri sabit olduğu için başlık, bölüm tabloları ve şerit hizalı kalır.
      Widget labelCell(_CompareRow r) => ConstrainedBox(
            constraints: const BoxConstraints(minHeight: _rowHeight),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(4, 4, 2, 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(r.label, style: fitWordsStyle(context, r.label, labelStyle, _labelWidth - 6)),
              ),
            ),
          );

      Widget valueCell(_CompareRow r, int col) {
        if (r.isBoolean && r.boolValues.length > col) {
          final status = r.statuses.length > col ? r.statuses[col] : (r.boolValues[col] ? 'var' : 'yok');
          final present = status.endsWith('var');
          // 'tahmin-*': aynı paketteki ilanların payı ya da kural; 'ai-*': motor bilmiyor, AI'nın o paket ve yıla göre tahmini.
          // İkisi de soluk renk + "~" ile gösterilir, ilanda yazan düz "Var"/"Yok" ile karıştırılmaz. 'bilinmiyor': AI yanıtı
          // henüz gelmedi ("…") ya da hiç tahmin vermedi ("–") — boş "Belirtilmemiş" duvarı yerine her hücrede bir şey gösterilir.
          final aiGuessed = status.startsWith('ai-') || status.startsWith('tahmin-');
          final share = r.shares.length > col ? r.shares[col] : null;
          if (status == 'bilinmiyor') {
            return ConstrainedBox(
              constraints: const BoxConstraints(minHeight: _rowHeight),
              child: Center(
                child: Text(
                  _aiEquipDone ? '–' : '…',
                  style: TextStyle(fontSize: 12, color: AppColors.of(context).faint),
                ),
              ),
            );
          }
          final baseColor = present ? AppColors.of(context).cheap : AppColors.of(context).pricey;
          final accent = aiGuessed ? baseColor.withValues(alpha: 0.6) : baseColor;
          // Simge ve yazı sığmazsa alt alta geçer (dar sütun / büyük yazı): taşma ya da kesme olmaz.
          // Zemin hafif saydam; tahminde yarısı. (Eskiden withValues(alpha: 1) zemini tam opak yapıyordu: ilanda yazan düz
          // "Var"/"Yok" yeşil/kırmızı kutu olarak çiziliyor, aynı renkteki yazı okunmuyordu.)
          final chipBg = present ? baseColor.withValues(alpha: 0.13) : baseColor.withValues(alpha: 0.09);
          final chip = Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
            decoration: BoxDecoration(
              color: aiGuessed ? chipBg.withValues(alpha: chipBg.a * 0.5) : chipBg,
              borderRadius: BorderRadius.circular(6),
            ),
            child: Wrap(
              alignment: WrapAlignment.center,
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 3,
              children: [
                Icon(present ? Icons.check_circle_rounded : Icons.cancel_rounded, size: 13, color: accent),
                Text(
                  '${aiGuessed ? "~" : ""}${present ? "Var" : "Yok"}${present && share != null ? " %${(share * 100).round()}" : ""}',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 11, fontWeight: present ? FontWeight.w700 : FontWeight.w500, color: accent),
                ),
              ],
            ),
          );
          return ConstrainedBox(
            constraints: const BoxConstraints(minHeight: _rowHeight),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
              child: Center(child: chip),
            ),
          );
        }
        final isBest = r.best.contains(col);
        final isWorst = r.worst.contains(col);
        final isWarn = r.warn.contains(col);
        final color = isBest ? AppColors.of(context).cheap : (isWarn || isWorst ? AppColors.of(context).pricey : null);
        return ConstrainedBox(
          constraints: const BoxConstraints(minHeight: _rowHeight),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
            child: Center(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 3, vertical: 2),
                decoration: isBest
                    ? BoxDecoration(color: AppColors.of(context).cheap.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(6))
                    : null,
                child: _cellText(
                  r.values[col],
                  TextStyle(fontSize: 12.5, fontWeight: isBest ? FontWeight.w800 : FontWeight.w600, color: color),
                  valueTextWidth,
                ),
              ),
            ),
          ),
        );
      }

      Widget header(CarListing car) => SizedBox(
            width: columnWidth,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(3, 0, 3, 6),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Stack(
                    children: [
                      GestureDetector(
                        onTap: () => _openCar(car),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: SizedBox(
                            width: imageWidth,
                            height: imageHeight,
                            child: ListingImage(url: car.imageUrl, fallbacks: car.images, cacheWidth: 240),
                          ),
                        ),
                      ),
                      Positioned(
                        top: 0,
                        right: 0,
                        child: GestureDetector(
                          onTap: () => _remove(car),
                          behavior: HitTestBehavior.opaque,
                          child: Padding(
                            padding: const EdgeInsets.all(4),
                            child: Container(
                              width: 22,
                              height: 22,
                              decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                              child: const Icon(Icons.close, size: 14, color: Colors.white),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  GestureDetector(
                    onTap: () => _openCar(car),
                    behavior: HitTestBehavior.opaque,
                    child: Text(
                      _shortName(car),
                      textAlign: TextAlign.center,
                      style: fitWordsStyle(
                        context,
                        _shortName(car),
                        const TextStyle(fontWeight: FontWeight.w700, fontSize: 11.5, height: 1.15),
                        columnWidth - 6,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          );

      final columnWidths = <int, TableColumnWidth>{
        0: const FixedColumnWidth(_labelWidth),
        for (var c = 1; c <= _slotCount; c++) c: FixedColumnWidth(columnWidth),
      };

      // Bölüm başlıkları ("📌 GENEL", "⚡ TEKNİK"…) tüm genişliği kaplar; aralarındaki satırlar birer tablo.
      final children = <Widget>[
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SizedBox(width: _labelWidth),
            for (final car in _cars) header(car),
            // Tek araçta sağdaki boş sütun: başlıkta kesikli "araç ekle" kutusu.
            if (_cars.length == 1)
              CompareAddSlot(
                width: columnWidth,
                imageWidth: imageWidth,
                imageHeight: imageHeight,
                headerHeight: headerHeight,
                onTap: _goToDiscover,
              ),
          ],
        ),
      ];
      var pending = <TableRow>[];
      void flush() {
        if (pending.isEmpty) return;
        children.add(Table(
          columnWidths: columnWidths,
          defaultVerticalAlignment: TableCellVerticalAlignment.middle,
          children: pending,
        ));
        pending = <TableRow>[];
      }

      for (var i = 0; i < rows.length; i++) {
        final r = rows[i];
        if (r.isHeader) {
          flush();
          children.add(Container(
            width: double.infinity,
            constraints: const BoxConstraints(minHeight: 32),
            alignment: Alignment.centerLeft,
            padding: const EdgeInsets.fromLTRB(4, 6, 4, 6),
            color: headerBg,
            child: Text(r.label, style: TextStyle(color: _accentText, fontSize: 10, fontWeight: FontWeight.bold)),
          ));
          continue;
        }
        pending.add(TableRow(
          decoration: i.isOdd ? BoxDecoration(color: stripe) : null,
          children: [
            labelCell(r),
            for (var c = 0; c < _cars.length; c++) valueCell(r, c),
            if (_cars.length == 1) const SizedBox.shrink(),
          ],
        ));
      }
      flush();

      return Column(
        key: _tableKey,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: children,
      );
    });
  }
}
