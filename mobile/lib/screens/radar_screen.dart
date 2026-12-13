import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:otopiyasa/models/radar.dart';
import 'package:otopiyasa/screens/detail_screen.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/relative_time.dart';
import 'package:otopiyasa/utils/tr_text.dart';
import 'package:otopiyasa/widgets/empty_state.dart';
import 'package:otopiyasa/widgets/listing_image.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

final _tl = NumberFormat.currency(locale: 'tr_TR', symbol: '₺', decimalDigits: 0);
final _num = NumberFormat.decimalPattern('tr_TR');

const _fuelTypes = ['', 'Benzin', 'Dizel', 'LPG', 'Hibrit', 'Elektrik'];
const _transmissions = ['', 'Manuel', 'Otomatik', 'Yarı Otomatik'];

/// RADAR — kriterine uyan ilan ilana düşer düşmez bildirim (web: /radar).
///
/// Sunucu yeni ilanları dakikada bir kontrol eder; eşleşme olunca uygulama içi bildirim + telefona push gelir.
/// [focusId] bildirimden gelindiyse o radarın eşleşmeleri doğrudan açılır.
class RadarScreen extends StatefulWidget {
  const RadarScreen({super.key, this.focusId = ''});

  final String focusId;

  @override
  State<RadarScreen> createState() => _RadarScreenState();
}

class _RadarScreenState extends State<RadarScreen> {
  final _api = ApiService();
  List<Radar>? _radars;
  String? _error;
  bool _focused = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (!_api.isLoggedIn) {
      setState(() => _radars = const []);
      return;
    }
    try {
      final items = await _api.fetchRadars();
      if (!mounted) return;
      setState(() {
        _radars = items;
        _error = null;
      });
      _openFocused(items);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    }
  }

  void _openFocused(List<Radar> items) {
    if (_focused || widget.focusId.isEmpty) return;
    _focused = true;
    final match = items.where((r) => r.id == widget.focusId).firstOrNull;
    if (match == null) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _openHits(match);
    });
  }

  void _toast(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  void _openHits(Radar radar) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => RadarHitsScreen(radar: radar)));
  }

  Future<void> _create({bool average = false}) async {
    final created = await showModalBottomSheet<Radar>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => average ? const _AverageAlertSheet() : const _RadarFormSheet(),
    );
    if (created == null || !mounted) return;
    setState(() => _radars = [created, ...?_radars]);
    _toast(average ? 'Ortalama fiyat alarmı kuruldu' : 'Radar kuruldu. Uyan ilan düşünce bildirim gelecek.');
  }

  Future<void> _patch(Radar radar, Map<String, dynamic> change, Radar optimistic) async {
    final before = _radars;
    setState(() => _radars = _radars?.map((r) => r.id == radar.id ? optimistic : r).toList());
    try {
      final saved = await _api.updateRadar(radar.id, change);
      if (!mounted) return;
      setState(() => _radars = _radars?.map((r) => r.id == radar.id ? saved : r).toList());
    } catch (e) {
      if (!mounted) return;
      setState(() => _radars = before);
      _toast(e.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _delete(Radar radar) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Radar silinsin mi?'),
        content: Text(radar.label),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Vazgeç')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Sil')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await _api.deleteRadar(radar.id);
      if (!mounted) return;
      setState(() => _radars = _radars?.where((r) => r.id != radar.id).toList());
    } catch (e) {
      _toast(e.toString().replaceFirst('Exception: ', ''));
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final radars = _radars;
    return Scaffold(
      appBar: AppBar(title: const Text('Radar')),
      floatingActionButton: _api.isLoggedIn
          ? FloatingActionButton.extended(
              onPressed: () => _create(),
              icon: const Icon(Icons.radar),
              label: const Text('Radar kur'),
            )
          : null,
      body: !_api.isLoggedIn
          ? _LoginPrompt(onLogin: () => Navigator.of(context).pushNamed('/login').then((_) => _load()))
          : _error != null && radars == null
              ? _Message(text: _error!, onRetry: _load)
              : radars == null
                  ? const Center(child: CircularProgressIndicator())
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                        children: [
                          Text(
                            'Ölçütünü kaydet; yeni ilanlar dakikada bir kontrol edilir. Uyan ilan düştüğünde ya da ölçütüne giren '
                            'bir ilanın fiyatı düştüğünde telefonuna bildirim gelir.',
                            style: TextStyle(color: c.muted, fontSize: 13, height: 1.4),
                          ),
                          const SizedBox(height: 16),
                          if (radars.where((r) => !r.isAverage).isEmpty)
                            const Card(
                              child: EmptyState(
                                compact: true,
                                icon: Icons.radar,
                                title: 'Henüz radarın yok',
                                message: 'Sağ alttaki "Radar kur" ile marka, fiyat ve yıl gibi ölçütlerini seç; uyan ilan düşünce bildirim gelir.',
                              ),
                            ),
                          for (final r in radars.where((r) => !r.isAverage))
                            _RadarCard(
                              radar: r,
                              onHits: () => _openHits(r),
                              onDelete: () => _delete(r),
                              onToggleActive: () => _patch(r, {'active': !r.active}, r.copyWith(active: !r.active)),
                              onTogglePush: () => _patch(r, {'notifyPush': !r.notifyPush}, r.copyWith(notifyPush: !r.notifyPush)),
                              onToggleEmail: () => _patch(r, {'notifyEmail': !r.notifyEmail}, r.copyWith(notifyEmail: !r.notifyEmail)),
                              onToggleDrops: () => _patch(
                                r,
                                {'includePriceDrops': !r.includePriceDrops},
                                r.copyWith(includePriceDrops: !r.includePriceDrops),
                              ),
                            ),
                          const SizedBox(height: 24),
                          Text(trUpper('Ortalama fiyat alarmı'), style: AppText.eyebrow(context)),
                          const SizedBox(height: 6),
                          Text(
                            'Bir model ailesinin piyasa ortalaması hedefinin altına inince haber verir (en fazla 3 günde bir).',
                            style: TextStyle(color: c.muted, fontSize: 12.5, height: 1.35),
                          ),
                          const SizedBox(height: 8),
                          for (final r in radars.where((r) => r.isAverage))
                            Card(
                              child: ListTile(
                                title: Text(r.label),
                                subtitle: Text(
                                  'Ortalama ${r.targetAvgPrice != null ? _tl.format(r.targetAvgPrice) : '—'} altına inince',
                                  style: TextStyle(color: c.muted, fontSize: 12.5),
                                ),
                                trailing: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Switch(
                                      value: r.active,
                                      onChanged: (_) => _patch(r, {'active': !r.active}, r.copyWith(active: !r.active)),
                                    ),
                                    IconButton(
                                      tooltip: 'Sil',
                                      icon: const Icon(Icons.delete_outline),
                                      onPressed: () => _delete(r),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          Align(
                            alignment: Alignment.centerLeft,
                            child: OutlinedButton.icon(
                              onPressed: () => _create(average: true),
                              icon: const Icon(Icons.add),
                              label: const Text('Ortalama alarmı kur'),
                            ),
                          ),
                        ],
                      ),
                    ),
    );
  }
}

class _RadarCard extends StatelessWidget {
  const _RadarCard({
    required this.radar,
    required this.onHits,
    required this.onDelete,
    required this.onToggleActive,
    required this.onTogglePush,
    required this.onToggleEmail,
    required this.onToggleDrops,
  });

  final Radar radar;
  final VoidCallback onHits;
  final VoidCallback onDelete;
  final VoidCallback onToggleActive;
  final VoidCallback onTogglePush;
  final VoidCallback onToggleEmail;
  final VoidCallback onToggleDrops;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final stats = [
      radar.hitCount > 0 ? '${_num.format(radar.hitCount)} eşleşme' : 'Henüz eşleşme yok',
      if (radar.lastHitAt != null) 'son ${relativeTimeTr(radar.lastHitAt!.toLocal())}',
      if (!radar.active) 'duraklatıldı',
    ].join(' · ');
    return Opacity(
      opacity: radar.active ? 1 : 0.6,
      child: Card(
        margin: const EdgeInsets.only(bottom: 12),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 6, 6),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(radar.label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5)),
                        const SizedBox(height: 2),
                        Text(stats, style: TextStyle(color: c.muted, fontSize: 12)),
                      ],
                    ),
                  ),
                  Switch(value: radar.active, onChanged: (_) => onToggleActive()),
                ],
              ),
              const SizedBox(height: 6),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  FilterChip(
                    label: const Text('Anlık bildirim'),
                    selected: radar.notifyPush,
                    onSelected: (_) => onTogglePush(),
                    visualDensity: VisualDensity.compact,
                  ),
                  FilterChip(
                    label: const Text('E-posta'),
                    selected: radar.notifyEmail,
                    onSelected: (_) => onToggleEmail(),
                    visualDensity: VisualDensity.compact,
                  ),
                  FilterChip(
                    label: const Text('Fiyatı düşenler'),
                    selected: radar.includePriceDrops,
                    onSelected: (_) => onToggleDrops(),
                    visualDensity: VisualDensity.compact,
                  ),
                ],
              ),
              Row(
                children: [
                  TextButton.icon(onPressed: onHits, icon: const Icon(Icons.list_alt, size: 18), label: const Text('Eşleşmeler')),
                  const Spacer(),
                  IconButton(tooltip: 'Sil', icon: const Icon(Icons.delete_outline), onPressed: onDelete),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Yeni radar formu (alt pencere). Kurulan radarı döner.
class _RadarFormSheet extends StatefulWidget {
  const _RadarFormSheet();

  @override
  State<_RadarFormSheet> createState() => _RadarFormSheetState();
}

class _RadarFormSheetState extends State<_RadarFormSheet> {
  final _api = ApiService();
  final _priceMin = TextEditingController();
  final _priceMax = TextEditingController();
  final _yearMin = TextEditingController();
  final _yearMax = TextEditingController();
  final _mileageMax = TextEditingController();
  final _city = TextEditingController();
  final _name = TextEditingController();

  List<String> _brands = const [''];
  Map<String, List<String>> _brandModels = const {};
  String _brand = '';
  String _model = '';
  String _fuel = '';
  String _transmission = '';
  String _market = '';
  bool _noDamage = false;
  bool _notifyPush = true;
  bool _notifyEmail = false;
  bool _includeDrops = true;
  bool _saving = false;
  String? _error;

  Timer? _debounce;
  RadarPreview? _preview;
  bool _previewLoading = false;
  int _previewSeq = 0;

  @override
  void initState() {
    super.initState();
    _loadBrands();
    for (final controller in [_priceMin, _priceMax, _yearMin, _yearMax, _mileageMax, _city]) {
      controller.addListener(_schedulePreview);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final controller in [_priceMin, _priceMax, _yearMin, _yearMax, _mileageMax, _city, _name]) {
      controller.dispose();
    }
    super.dispose();
  }

  Future<void> _loadBrands() async {
    try {
      final data = await _api.fetchBrandModels();
      final brands = (data['brands'] as List<dynamic>? ?? []).map((e) => e.toString()).toList();
      final raw = (data['brandFamilies'] ?? data['brandModels']) as Map<String, dynamic>? ?? {};
      if (!mounted) return;
      setState(() {
        _brands = ['', ...brands];
        _brandModels = raw.map((k, v) => MapEntry(k, (v as List<dynamic>).map((e) => e.toString()).toList()));
      });
    } catch (_) {
      // Marka listesi gelmezse yine de fiyat/yıl/şehirle radar kurulabilir.
    }
  }

  static String _digits(TextEditingController c) => c.text.replaceAll(RegExp(r'\D'), '');

  Map<String, dynamic> get _filters => {
        if (_brand.isNotEmpty) 'brand': _brand,
        if (_brand.isNotEmpty && _model.isNotEmpty) 'model': _model,
        if (_digits(_priceMin).isNotEmpty) 'priceMin': _digits(_priceMin),
        if (_digits(_priceMax).isNotEmpty) 'priceMax': _digits(_priceMax),
        if (_digits(_yearMin).isNotEmpty) 'yearMin': _digits(_yearMin),
        if (_digits(_yearMax).isNotEmpty) 'yearMax': _digits(_yearMax),
        if (_digits(_mileageMax).isNotEmpty) 'mileageMax': _digits(_mileageMax),
        if (_city.text.trim().isNotEmpty) 'city': _city.text.trim(),
        if (_fuel.isNotEmpty) 'fuelType': _fuel,
        if (_transmission.isNotEmpty) 'transmission': _transmission,
        if (_market.isNotEmpty) 'market': _market,
        if (_noDamage) 'noDamage': 'true',
      };

  void _schedulePreview() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 500), _runPreview);
  }

  Future<void> _runPreview() async {
    final seq = ++_previewSeq;
    setState(() => _previewLoading = true);
    try {
      final preview = await _api.previewRadar(_filters);
      if (!mounted || seq != _previewSeq) return;
      setState(() {
        _preview = preview;
        _previewLoading = false;
      });
    } catch (_) {
      if (!mounted || seq != _previewSeq) return;
      setState(() => _previewLoading = false);
    }
  }

  void _set(VoidCallback change) {
    setState(change);
    _schedulePreview();
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final radar = await _api.createRadar(
        filters: _filters,
        name: _name.text.trim(),
        notifyPush: _notifyPush,
        notifyEmail: _notifyEmail,
        includePriceDrops: _includeDrops,
      );
      if (mounted) Navigator.of(context).pop(radar);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _dropdown({
    required String label,
    required String value,
    required List<String> options,
    required ValueChanged<String> onChanged,
    bool enabled = true,
    String emptyLabel = 'Tümü',
  }) {
    final safe = options.contains(value) ? options : [value, ...options];
    return DropdownButtonFormField<String>(
      key: ValueKey('$label-$value-${safe.length}'),
      initialValue: value,
      isExpanded: true,
      isDense: true,
      decoration: InputDecoration(labelText: label),
      items: safe
          .map((o) => DropdownMenuItem(value: o, child: Text(o.isEmpty ? emptyLabel : o, style: const TextStyle(fontSize: 13.5))))
          .toList(),
      onChanged: enabled ? (v) => onChanged(v ?? '') : null,
    );
  }

  Widget _number(TextEditingController controller, String label, {String? hint}) => TextField(
        controller: controller,
        keyboardType: TextInputType.number,
        inputFormatters: [FilteringTextInputFormatter.digitsOnly, _ThousandsFormatter()],
        decoration: InputDecoration(labelText: label, hintText: hint),
      );

  String _previewText() {
    final p = _preview;
    if (_previewLoading) return 'Sayılıyor…';
    if (p == null) return 'En az bir ölçüt seç: marka, fiyat, yıl, şehir ya da km.';
    if (!p.ok) return p.error ?? 'En az bir ölçüt seç.';
    final active = p.active != null ? _num.format(p.active) : '—';
    final week = p.lastWeek;
    final weekText = week == null
        ? ''
        : week == 0
            ? ' Son 7 günde uyan yeni ilan düşmedi; bildirim seyrek gelir.'
            : ' Son 7 günde ${_num.format(week)} yeni ilan düştü.';
    return 'Şu an $active ilan uyuyor.$weekText';
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final models = _brand.isEmpty ? const <String>[] : (_brandModels[_brand] ?? const <String>[]);
    return Padding(
      padding: EdgeInsets.only(bottom: sheetBottomInset(context)),
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('Yeni radar', style: AppText.display(size: 18)),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(
                child: _dropdown(
                  label: 'Marka',
                  value: _brand,
                  options: _brands,
                  onChanged: (v) => _set(() {
                    _brand = v;
                    _model = '';
                  }),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _dropdown(
                  label: 'Model',
                  value: _model,
                  options: ['', ...models],
                  enabled: _brand.isNotEmpty && models.isNotEmpty,
                  emptyLabel: _brand.isEmpty ? 'Önce marka' : 'Tümü',
                  onChanged: (v) => _set(() => _model = v),
                ),
              ),
            ]),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: _number(_priceMin, 'Min fiyat (₺)')),
              const SizedBox(width: 8),
              Expanded(child: _number(_priceMax, 'Maks fiyat (₺)')),
            ]),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(
                child: TextField(
                  controller: _yearMin,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                  decoration: const InputDecoration(labelText: 'Min yıl'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _yearMax,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                  decoration: const InputDecoration(labelText: 'Maks yıl'),
                ),
              ),
            ]),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: _number(_mileageMax, 'Maks km')),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: _city,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(labelText: 'Şehir'),
                ),
              ),
            ]),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(
                child: _dropdown(label: 'Yakıt', value: _fuel, options: _fuelTypes, onChanged: (v) => _set(() => _fuel = v)),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _dropdown(
                  label: 'Vites',
                  value: _transmission,
                  options: _transmissions,
                  onChanged: (v) => _set(() => _transmission = v),
                ),
              ),
            ]),
            const SizedBox(height: 12),
            Text('Fiyat koşulu', style: TextStyle(color: c.muted, fontSize: 12.5)),
            const SizedBox(height: 6),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                for (final opt in const [('', 'Hepsi'), ('below', 'Piyasa değerinin altında'), ('deal', 'Yalnızca fırsatlar')])
                  ChoiceChip(
                    label: Text(opt.$2),
                    selected: _market == opt.$1,
                    onSelected: (_) => _set(() => _market = opt.$1),
                  ),
                FilterChip(
                  label: const Text('Hasarsız'),
                  selected: _noDamage,
                  onSelected: (v) => _set(() => _noDamage = v),
                ),
              ],
            ),
            if (_market == 'below')
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Emsallerine göre hesaplanan piyasa değerinin en az %5 altındaki ilanlar.',
                  style: TextStyle(color: c.muted, fontSize: 12),
                ),
              ),
            if (_market == 'deal')
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Fırsat rozetini alan ilanlar: 2015 ve sonrası, piyasa değerinin %10–40 altı, ağır hasarsız.',
                  style: TextStyle(color: c.muted, fontSize: 12),
                ),
              ),
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: c.surface2,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: c.border),
              ),
              child: Text(_previewText(), style: TextStyle(fontSize: 13, color: c.muted, height: 1.35)),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _name,
              maxLength: 60,
              decoration: const InputDecoration(labelText: 'Radar adı (isteğe bağlı)', counterText: ''),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: _notifyPush,
              onChanged: (v) => setState(() => _notifyPush = v),
              title: const Text('Anlık bildirim'),
              subtitle: const Text('Telefona ve tarayıcıya', style: TextStyle(fontSize: 12)),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: _notifyEmail,
              onChanged: (v) => setState(() => _notifyEmail = v),
              title: const Text('E-posta özeti'),
              subtitle: const Text('En fazla 30 dakikada bir', style: TextStyle(fontSize: 12)),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              value: _includeDrops,
              onChanged: (v) => setState(() => _includeDrops = v),
              title: const Text('Fiyatı düşenleri de bildir'),
              subtitle: const Text('Fiyatı düşüp ölçütüne giren ilanlar', style: TextStyle(fontSize: 12)),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(_error!, style: TextStyle(color: c.pricey)),
              ),
            FilledButton.icon(
              onPressed: _saving ? null : _save,
              icon: const Icon(Icons.radar),
              label: Text(_saving ? 'Kuruluyor…' : 'Radarı kur'),
            ),
          ],
        ),
      ),
    );
  }
}

/// Ortalama fiyat alarmı formu.
class _AverageAlertSheet extends StatefulWidget {
  const _AverageAlertSheet();

  @override
  State<_AverageAlertSheet> createState() => _AverageAlertSheetState();
}

class _AverageAlertSheetState extends State<_AverageAlertSheet> {
  final _api = ApiService();
  final _target = TextEditingController();
  List<String> _brands = const [''];
  Map<String, List<String>> _brandModels = const {};
  String _brand = '';
  String _model = '';
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _api.fetchBrandModels().then((data) {
      final brands = (data['brands'] as List<dynamic>? ?? []).map((e) => e.toString()).toList();
      final raw = (data['brandFamilies'] ?? data['brandModels']) as Map<String, dynamic>? ?? {};
      if (!mounted) return;
      setState(() {
        _brands = ['', ...brands];
        _brandModels = raw.map((k, v) => MapEntry(k, (v as List<dynamic>).map((e) => e.toString()).toList()));
      });
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _target.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final target = int.tryParse(_target.text.replaceAll(RegExp(r'\D'), ''));
    if (_brand.isEmpty || target == null) {
      setState(() => _error = 'Marka ve hedef ortalamayı gir.');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final radar = await _api.createRadar(
        kind: 'avg',
        filters: {'brand': _brand, if (_model.isNotEmpty) 'model': _model},
        targetAvgPrice: target,
      );
      if (mounted) Navigator.of(context).pop(radar);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final models = _brand.isEmpty ? const <String>[] : (_brandModels[_brand] ?? const <String>[]);
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + sheetBottomInset(context)),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Ortalama fiyat alarmı', style: AppText.display(size: 18)),
          const SizedBox(height: 12),
          DropdownButtonFormField<String>(
            key: ValueKey('avg-brand-${_brands.length}'),
            initialValue: _brand,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Marka'),
            items: _brands.map((b) => DropdownMenuItem(value: b, child: Text(b.isEmpty ? 'Seç' : b))).toList(),
            onChanged: (v) => setState(() {
              _brand = v ?? '';
              _model = '';
            }),
          ),
          const SizedBox(height: 10),
          DropdownButtonFormField<String>(
            key: ValueKey('avg-model-$_brand'),
            initialValue: _model,
            isExpanded: true,
            decoration: const InputDecoration(labelText: 'Model'),
            items: ['', ...models].map((m) => DropdownMenuItem(value: m, child: Text(m.isEmpty ? 'Tümü' : m))).toList(),
            onChanged: models.isEmpty ? null : (v) => setState(() => _model = v ?? ''),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _target,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, _ThousandsFormatter()],
            decoration: const InputDecoration(labelText: 'Hedef ortalama (₺)'),
          ),
          if (_error != null)
            Padding(padding: const EdgeInsets.only(top: 8), child: Text(_error!, style: TextStyle(color: c.pricey))),
          const SizedBox(height: 12),
          FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? 'Kuruluyor…' : 'Alarm kur')),
        ],
      ),
    );
  }
}

/// Radarın yakaladığı ilanlar.
class RadarHitsScreen extends StatefulWidget {
  const RadarHitsScreen({super.key, required this.radar});

  final Radar radar;

  @override
  State<RadarHitsScreen> createState() => _RadarHitsScreenState();
}

class _RadarHitsScreenState extends State<RadarHitsScreen> {
  final _api = ApiService();
  late Future<(List<RadarHit>, int)> _future;

  @override
  void initState() {
    super.initState();
    _future = _api.fetchRadarHits(widget.radar.id);
  }

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Eşleşmeler')),
      body: RefreshIndicator(
        onRefresh: () async {
          setState(() => _future = _api.fetchRadarHits(widget.radar.id));
          await _future;
        },
        child: FutureBuilder<(List<RadarHit>, int)>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snapshot.hasError) {
              return ListView(children: [
                Padding(
                  padding: const EdgeInsets.all(32),
                  child: Text(snapshot.error.toString().replaceFirst('Exception: ', ''), textAlign: TextAlign.center),
                ),
              ]);
            }
            final (items, removed) = snapshot.data ?? (const <RadarHit>[], 0);
            return ListView(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 24),
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(4, 0, 4, 10),
                  child: Text(widget.radar.label, style: const TextStyle(fontWeight: FontWeight.w600)),
                ),
                if (items.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Text(
                      'Bu radar henüz ilan yakalamadı. Uyan yeni ilan düşünce burada listelenir.'
                      '${removed > 0 ? ' ($removed eşleşme yayından kalktı.)' : ''}',
                      style: TextStyle(color: c.muted),
                    ),
                  ),
                for (final hit in items) _HitTile(hit: hit),
                if (items.isNotEmpty && removed > 0)
                  Padding(
                    padding: const EdgeInsets.all(8),
                    child: Text('$removed eşleşme yayından kalktığı için listede yok.', style: TextStyle(color: c.muted, fontSize: 12)),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _HitTile extends StatelessWidget {
  const _HitTile({required this.hit});

  final RadarHit hit;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final car = hit.car;
    final when = hit.at != null ? relativeTimeTr(hit.at!.toLocal()) : '';
    final badge = hit.kind == 'price' && hit.oldPrice != null ? 'Fiyatı düştü (önce ${_tl.format(hit.oldPrice)})' : 'Yeni ilan';
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DetailScreen(carId: car.id))),
        child: Padding(
          padding: const EdgeInsets.all(8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: SizedBox(
                  width: 104,
                  height: 72,
                  child: ListingImage(url: car.imageUrl, fallbacks: car.images, cacheWidth: 240),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(car.title, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
                    const SizedBox(height: 2),
                    Text(
                      '${_tl.format(car.price)} · ${car.year} · ${_num.format(car.mileage)} km · ${car.city}',
                      style: TextStyle(color: c.muted, fontSize: 12.5),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      [badge, if (when.isNotEmpty) when].join(' · '),
                      style: TextStyle(color: hit.kind == 'price' ? c.cheap : c.faint, fontSize: 11.5),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _LoginPrompt extends StatelessWidget {
  const _LoginPrompt({required this.onLogin});

  final VoidCallback onLogin;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.radar, size: 48),
              const SizedBox(height: 12),
              const Text('Radar kurmak için giriş yap', style: TextStyle(fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              FilledButton(onPressed: onLogin, child: const Text('Giriş yap / Kayıt ol')),
            ],
          ),
        ),
      );
}

class _Message extends StatelessWidget {
  const _Message({required this.text, required this.onRetry});

  final String text;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(text, textAlign: TextAlign.center),
              const SizedBox(height: 12),
              OutlinedButton(onPressed: onRetry, child: const Text('Tekrar dene')),
            ],
          ),
        ),
      );
}

/// Rakamları binlik ayraçla gösterir (1500000 → 1.500.000).
class _ThousandsFormatter extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue oldValue, TextEditingValue newValue) {
    final digits = newValue.text.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return const TextEditingValue();
    if (digits.length > 12) return oldValue;
    final formatted = _num.format(int.parse(digits));
    return TextEditingValue(text: formatted, selection: TextSelection.collapsed(offset: formatted.length));
  }
}
