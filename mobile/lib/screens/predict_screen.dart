import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:share_plus/share_plus.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/data/model_advisories.dart';
import 'package:otopiyasa/models/car.dart' show ChecklistItem;
import 'package:otopiyasa/widgets/buyer_checklist.dart';
import 'package:otopiyasa/widgets/car_parts_diagram.dart';
import 'package:otopiyasa/widgets/sheet_insets.dart';

/// FİYAT TAHMİNİ — web'deki `/predict` sayfasının mobil karşılığı.
///
/// Model sunucuda (log-fiyat regresyonu, marka+model havuzlaması); burada
/// yalnızca giriş alınıp sonuç gösteriliyor. Sunucu tahminin yanında güven
/// aralığı, yıllık değer kaybı ve emsal ilanları da döndürüyor.
class PredictScreen extends StatefulWidget {
  const PredictScreen({super.key});

  @override
  State<PredictScreen> createState() => _PredictScreenState();
}

class _PredictScreenState extends State<PredictScreen> {
  final _api = ApiService();
  final _brand = TextEditingController();
  final _model = TextEditingController();
  final _year = TextEditingController();
  final _mileage = TextEditingController();
  final _money = NumberFormat.decimalPattern('tr_TR');
  final GlobalKey _certificateKey = GlobalKey();

  String _condition = 'clean';
  String? _transmission;
  String? _fuelType;
  // Paket (isteğe bağlı): model ailesinin yayındaki ilanlarında görülen paketler (bkz. /api/variants).
  String? _variant;
  List<Map<String, dynamic>> _variants = const [];
  Timer? _variantTimer;
  String _variantQuery = '';
  static const _transmissions = ['Manuel', 'Otomatik', 'Yarı Otomatik'];
  static const _fuels = ['Benzin', 'Dizel', 'LPG & Benzin', 'Hibrit', 'Elektrik'];

  /// Mobil parça anahtarı → sunucudaki parça kimliği (src/lib/car-parts-layout.ts INITIAL_PARTS).
  static const Map<String, String> _panelIds = {
    'hood': 'kaput',
    'roof': 'tavan',
    'trunk': 'bagaj',
    'f_l_fender': 'sol_on_camurluk',
    'f_r_fender': 'sag_on_camurluk',
    'f_l_door': 'sol_on_kapi',
    'f_r_door': 'sag_on_kapi',
    'r_l_door': 'sol_arka_kapi',
    'r_r_door': 'sag_arka_kapi',
    'r_l_fender': 'sol_arka_camurluk',
    'r_r_fender': 'sag_arka_camurluk',
  };
  static const Map<String, String> _stateIds = {'local': 'lokal', 'painted': 'boyali', 'replaced': 'degisen'};
  bool _showPanelDetails = false;
  final Map<String, String> _panelStates = {
    'hood': 'original',
    'roof': 'original',
    'trunk': 'original',
    'f_l_fender': 'original',
    'f_r_fender': 'original',
    'f_l_door': 'original',
    'f_r_door': 'original',
    'r_l_door': 'original',
    'r_r_door': 'original',
    'r_l_fender': 'original',
    'r_r_fender': 'original',
  };

  static const Map<String, String> _panelNames = {
    'hood': 'Ön Kaput',
    'roof': 'Tavan',
    'trunk': 'Bagaj',
    'f_l_fender': 'Sol Ön Çamurluk',
    'f_r_fender': 'Sağ Ön Çamurluk',
    'f_l_door': 'Sol Ön Kapı',
    'f_r_door': 'Sağ Ön Kapı',
    'r_l_door': 'Sol Arka Kapı',
    'r_r_door': 'Sağ Arka Kapı',
    'r_l_fender': 'Sol Arka Çamurluk',
    'r_r_fender': 'Sağ Arka Çamurluk',
  };

  // Hazır seçim örnek parça işaretlemez: parça adedi tahmine girdiği için örnek işaret uydurma adet olurdu. Şemada işaretli
  // parçalar korunur; yoksa adet "belirtilmedi" kalır (sunucu bu modeldeki boyalı ilanların ortalama adedini varsayar).
  void _setPresetCondition(String cond) {
    setState(() {
      _condition = cond;
      if (cond == 'clean') _panelStates.updateAll((k, v) => 'original');
    });
  }

  /// Şemada işaretlenen parçalar (sunucu biçiminde); hiç yoksa boş.
  List<Map<String, String>> get _markedParts => [
        for (final e in _panelStates.entries)
          if (e.value != 'original' && _panelIds[e.key] != null && _stateIds[e.value] != null)
            {'id': _panelIds[e.key]!, 'state': _stateIds[e.value]!},
      ];

  void _scheduleVariants() {
    final brand = _brand.text.trim();
    final model = _model.text.trim();
    final year = int.tryParse(_year.text.trim()) ?? 0;
    final query = '$brand|$model|$year';
    if (query == _variantQuery) return;
    _variantTimer?.cancel();
    if (brand.length < 2 || model.isEmpty || year < 1980) {
      _variantQuery = query;
      if (_variants.isNotEmpty || _variant != null) {
        setState(() {
          _variants = const [];
          _variant = null;
        });
      }
      return;
    }
    _variantTimer = Timer(const Duration(milliseconds: 700), () async {
      _variantQuery = query;
      final list = await _api.fetchVariants(brand, model, year).catchError((_) => <Map<String, dynamic>>[]);
      if (!mounted || query != '${_brand.text.trim()}|${_model.text.trim()}|${int.tryParse(_year.text.trim()) ?? 0}') return;
      setState(() {
        _variants = list;
        if (_variant != null && !list.any((v) => v['key'] == _variant)) _variant = null;
      });
    });
  }

  void _cyclePanel(String key) {
    setState(() {
      // Hafiften ağıra: Orijinal → Lokal boyalı → Boyalı → Değişen → Orijinal (web'deki şemayla aynı).
      final cur = _panelStates[key] ?? 'original';
      final next = cur == 'original'
          ? 'local'
          : cur == 'local'
              ? 'painted'
              : cur == 'painted'
                  ? 'replaced'
                  : 'original';
      _panelStates[key] = next;

      // Değişen parça da fiyat modelinde "boya/değişen var" sınıfıdır. "Ağır hasar kaydı" ayrı bir beyandır, parça şemasından
      // çıkarılmaz; ön ayarla seçildiyse korunur. Eskiden tek değişen parça aracı hasar kayıtlı gibi fiyatlıyordu.
      final hasReplaced = _panelStates.values.any((s) => s == 'replaced');
      final hasPainted = _panelStates.values.any((s) => s == 'painted' || s == 'local');
      if (_condition == 'damaged') {
        // kayıt beyanı korunur
      } else if (hasReplaced || hasPainted) {
        _condition = 'painted';
      } else {
        _condition = 'clean';
      }
    });
  }

  Map<String, dynamic>? _result;
  bool _loading = false;
  /// Sonuç kartı formun altında kalıyor; tahmin gelince oraya kaydırmak için.
  final _resultKey = GlobalKey();
  String? _error;

  bool _photoLoading = false;
  final List<String> _photoPreviews = [];
  String? _photoNote;
  String? _photoError;

  @override
  void initState() {
    super.initState();
    for (final c in [_brand, _model, _year]) {
      c.addListener(_scheduleVariants);
    }
  }

  @override
  void dispose() {
    _variantTimer?.cancel();
    for (final c in [_brand, _model, _year, _mileage]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Fotoğraftan otomatik doldurma — web'deki handlePhoto ile aynı akış:
  /// 1024px'e küçült, Gemini Vision'a gönder, marka/model/yıl/durumu doldur.
  Future<void> _pickPhotos() async {
    final picked = await ImagePicker().pickMultiImage(limit: 6, imageQuality: 85);
    if (picked.isEmpty) return;

    setState(() {
      _photoError = null;
      _photoNote = null;
      _photoLoading = true;
      _photoPreviews.clear();
    });

    try {
      final images = <Map<String, String>>[];
      for (final file in picked) {
        final bytes = await file.readAsBytes();
        final decoded = img.decodeImage(bytes);
        if (decoded == null) continue;
        final resized = decoded.width > 1024 ? img.copyResize(decoded, width: 1024) : decoded;
        final jpeg = img.encodeJpg(resized, quality: 85);
        final base64 = base64Encode(jpeg);
        images.add({'image': base64, 'mimeType': 'image/jpeg'});
        _photoPreviews.add(base64);
      }

      final analysis = await _api.analyzeCarPhoto(images);
      if (analysis == null) throw Exception('Fotoğraf analiz edilemedi.');

      setState(() {
        if (analysis['brand'] != null) _brand.text = analysis['brand'].toString();
        if (analysis['model'] != null) _model.text = analysis['model'].toString();
        if (analysis['year'] is num) _year.text = (analysis['year'] as num).toInt().toString();
        if (analysis['condition'] != null) {
          final c = analysis['condition'].toString();
          // Fotoğraftaki görünür hasar bir hasar kaydı (pert/ağır hasar) değildir; en yakın sınıf "boya/değişen var".
          if (['clean', 'painted', 'damaged'].contains(c)) _setPresetCondition(c == 'damaged' ? 'painted' : c);
        }
        final note = analysis['note']?.toString() ?? '';
        final damageNote = analysis['damageNote']?.toString();
        _photoNote = [note, if (damageNote != null && damageNote.isNotEmpty) 'Hasar: $damageNote']
            .where((s) => s.isNotEmpty)
            .join(' ');
      });
    } catch (e) {
      setState(() => _photoError = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _photoLoading = false);
    }
  }

  Future<void> _predict() async {
    FocusScope.of(context).unfocus();
    if (_transmission == null || _fuelType == null) {
      setState(() => _error = 'Vites ve yakıt türünü seç.');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
      _result = null;
    });
    try {
      final result = await _api.predictPrice(
        brand: _brand.text.trim(),
        model: _model.text.trim(),
        year: int.tryParse(_year.text.trim()) ?? 0,
        mileage: int.tryParse(_mileage.text.replaceAll(RegExp(r'\D'), '')) ?? 0,
        condition: _condition,
        transmission: _transmission,
        fuelType: _fuelType,
        variant: _variant,
        parts: _markedParts,
      );
      setState(() => _result = result);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final target = _resultKey.currentContext;
        if (target != null) {
          Scrollable.ensureVisible(target, duration: const Duration(milliseconds: 350), curve: Curves.easeOut);
        }
      });
    } catch (e) {
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final prediction = _result?['prediction'] as Map<String, dynamic>? ?? _result;
    final price = (prediction?['predictedPrice'] as num?)?.toInt();
    final lower = (prediction?['lowerBound'] as num?)?.toInt();
    final upper = (prediction?['upperBound'] as num?)?.toInt();
    final matchedModel = prediction?['matchedModel']?.toString();

    return Scaffold(
      appBar: AppBar(title: const Text('Fiyat Tahmini')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Row(
                    children: [
                      Icon(Icons.photo_camera_outlined, size: 18),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Fotoğrafla otomatik doldur',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Araç fotoğrafı yükle — AI markayı, modeli ve hasar durumunu tanıyıp formu doldursun '
                    '(en fazla 6 fotoğraf, farklı açılar daha isabetli olur).',
                    style: TextStyle(fontSize: 11.5, color: Colors.white54),
                  ),
                  const SizedBox(height: 10),
                  OutlinedButton.icon(
                    onPressed: _photoLoading ? null : _pickPhotos,
                    icon: const Icon(Icons.add_a_photo_outlined),
                    label: Text(_photoLoading ? 'Analiz ediliyor…' : 'Fotoğraf(lar) seç'),
                  ),
                  if (_photoPreviews.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 56,
                      child: ListView.separated(
                        scrollDirection: Axis.horizontal,
                        itemCount: _photoPreviews.length,
                        separatorBuilder: (_, _) => const SizedBox(width: 6),
                        itemBuilder: (_, i) => ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: Image.memory(base64Decode(_photoPreviews[i]), width: 56, height: 56, fit: BoxFit.cover),
                        ),
                      ),
                    ),
                  ],
                  if (_photoNote != null && _photoNote!.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text('$_photoNote', style: const TextStyle(fontSize: 12, color: Colors.amberAccent)),
                  ],
                  if (_photoError != null) ...[
                    const SizedBox(height: 8),
                    Text(_photoError!, style: const TextStyle(fontSize: 12, color: Colors.redAccent)),
                  ],
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _brand,
            decoration: const InputDecoration(labelText: 'Marka'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _model,
            decoration: const InputDecoration(labelText: 'Model'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _year,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'Yıl'),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _mileage,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: 'Kilometre'),
          ),
          const SizedBox(height: 12),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: DropdownButtonFormField<String>(
                  initialValue: _transmission,
                  isExpanded: true,
                  hint: const Text('Seç'),
                  decoration: const InputDecoration(labelText: 'Vites'),
                  items: _transmissions.map((t) => DropdownMenuItem(value: t, child: Text(t))).toList(),
                  onChanged: (v) => setState(() => _transmission = v),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: DropdownButtonFormField<String>(
                  initialValue: _fuelType,
                  isExpanded: true,
                  hint: const Text('Seç'),
                  decoration: const InputDecoration(labelText: 'Yakıt'),
                  items: _fuels.map((f) => DropdownMenuItem(value: f, child: Text(f))).toList(),
                  onChanged: (v) => setState(() => _fuelType = v),
                ),
              ),
            ],
          ),
          if (_variants.isNotEmpty) ...[
            const SizedBox(height: 12),
            DropdownButtonFormField<String?>(
              key: ValueKey('variant-$_variantQuery'),
              initialValue: _variant,
              isExpanded: true,
              // Açılan listede uzun paket adı sarar (sabit 48 dp yükseklik ikinci satırı kesiyordu).
              itemHeight: null,
              // Kutudaki seçili değer tek satır yüksekliğinde: dar ekranda / büyük yazıda sığmazsa kesilmek yerine küçülür.
              selectedItemBuilder: (context) => [
                _fitLine('Bilmiyorum / seçmeyeceğim'),
                for (final v in _variants) _fitLine('${v['label']} (${v['count']} ilan)'),
              ],
              decoration: const InputDecoration(
                labelText: 'Paket (isteğe bağlı)',
                helperText: 'Paket seçersen tahmin, aynı paketteki ilanların fiyat farkını da hesaba katar.',
                helperMaxLines: 3,
              ),
              items: [
                const DropdownMenuItem<String?>(value: null, child: Text('Bilmiyorum / seçmeyeceğim')),
                for (final v in _variants)
                  DropdownMenuItem<String?>(
                    value: v['key']?.toString(),
                    child: Text('${v['label']} (${v['count']} ilan)', softWrap: true),
                  ),
              ],
              onChanged: (v) => setState(() => _variant = v),
            ),
          ],
          const SizedBox(height: 12),
          const SizedBox(height: 8),
          _buildEkspertizCard(),
          const SizedBox(height: 20),
          FilledButton(
            onPressed: _loading ? null : _predict,
            child: Text(_loading ? 'Hesaplanıyor…' : 'Tahmin et'),
          ),

          if (_error != null) ...[
            const SizedBox(height: 16),
            Text(_error!, style: const TextStyle(color: Colors.redAccent)),
          ],

          if (price != null) ...[
            const SizedBox(height: 24),
            Card(
              key: _resultKey,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Tahmini Piyasa Değeri',
                        style: TextStyle(color: Colors.white70, fontSize: 13)),
                    const SizedBox(height: 4),
                    Text('${_money.format(price)} ₺',
                        style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w900, color: Color(0xFF34D399))),
                    if (lower != null && upper != null) ...[
                      const SizedBox(height: 6),
                      Text(
                        'Adil Emsal Aralığı: ${_money.format(lower)} – ${_money.format(upper)} ₺',
                        style: const TextStyle(fontSize: 13, color: Colors.white70),
                      ),
                    ],
                    if (matchedModel != null &&
                        matchedModel.isNotEmpty &&
                        matchedModel.toLowerCase() != _model.text.trim().toLowerCase()) ...[
                      const SizedBox(height: 6),
                      Text('"${_model.text.trim()}" yerine "$matchedModel" eşleştirildi',
                          style: const TextStyle(fontSize: 12, color: Colors.white54)),
                    ],

                    const SizedBox(height: 14),
                    // Tahmin isabeti: geriye dönük testte ÖLÇÜLEN değerler (sunucu emsal sayısına göre gönderir, bkz.
                    // src/lib/prediction-accuracy.ts). Eskiden emsal sayısından uydurulan "%90+ güven", "±%4 sapma" yazılıyordu.
                    Builder(
                      builder: (context) {
                        final sampleSize = (prediction?['sampleSize'] as num?)?.toInt() ?? 0;
                        final outliersRemoved = (prediction?['outliersRemoved'] as num?)?.toInt();
                        final acc = prediction?['accuracy'] as Map<String, dynamic>?;
                        final level = acc?['level']?.toString();
                        final Color confidenceColor = level == 'yuksek'
                            ? const Color(0xFF10B981)
                            : level == 'orta'
                                ? const Color(0xFFF59E0B)
                                : acc != null
                                    ? const Color(0xFFF87171)
                                    : const Color(0xFF38BDF8);
                        final confidenceTitle = acc?['label']?.toString() ?? 'İsabet ölçülemedi';
                        final numFmt = NumberFormat.decimalPattern('tr_TR');
                        String pct(dynamic v) => '%${numFmt.format((v as num?) ?? 0)}';
                        // Emsal sayısı, tahminin kullandığı en güncel aile ilanları içinden ±3 model yılındakiler (yayındaki tüm
                        // ilanlar değil: kalabalık modellerde gerçek ilan sayısı daha fazladır).
                        final input = acc?['input']?.toString();
                        final inputText = input == 'paket'
                            ? 'paket ve parça şeması girildiğinde'
                            : input == 'sema'
                                ? 'parça şeması girildiğinde'
                                : 'parça şeması ve paket girilmeden';
                        final accFull = prediction?['accuracyFull'] as Map<String, dynamic>?;
                        final fullHint = acc != null &&
                                accFull != null &&
                                ((accFull['within10Pct'] as num?) ?? 0) > ((acc['within10Pct'] as num?) ?? 0)
                            ? 'Parça şemasını işaretleyip paketi de seçersen bu kademede ölçülen ±%10 isabet '
                                '${pct(acc['within10Pct'])} yerine ${pct(accFull['within10Pct'])}.'
                            : null;
                        final confidenceDesc = acc != null
                            ? 'Tahminde aynı model ailesinin en güncel ilanları kullanıldı; bunların $sampleSize tanesi ±3 model yılı '
                                'içinde (emsal). Geçmiş ilanlarla yapılan testte, bu kadar emsali olan araçlarda $inputText tahminin '
                                'ilan fiyatına uzaklığı:'
                            : sampleSize > 0
                                ? 'Tahminde aynı model ailesinin en güncel ilanları kullanıldı; bunların $sampleSize tanesi ±3 model yılı '
                                    'içinde (emsal). Bu hesap yöntemi için isabet ölçümü yok; geniş bir aralık bekle.'
                                : 'Bu model için yayında emsal ilan yok; tahmin marka ya da tüm ilanlar üzerinden kuruldu ve bu durumun '
                                    'isabeti test edilmedi. Geniş bir aralık bekle.';

                        return Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.04),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.analytics_outlined, size: 16, color: Color(0xFF38BDF8)),
                                  const SizedBox(width: 6),
                                  const Expanded(
                                    child: Text(
                                      'Tahmin isabeti (ölçülmüş)',
                                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Colors.white70),
                                    ),
                                  ),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                                    decoration: BoxDecoration(
                                      color: confidenceColor.withValues(alpha: 0.15),
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(color: confidenceColor.withValues(alpha: 0.3)),
                                    ),
                                    child: Text(
                                      confidenceTitle,
                                      style: TextStyle(color: confidenceColor, fontSize: 10.5, fontWeight: FontWeight.bold),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 6),
                              Text(confidenceDesc, style: const TextStyle(fontSize: 11.5, color: Colors.white60)),
                              if (acc != null) ...[
                                const SizedBox(height: 8),
                                Row(
                                  children: [
                                    Expanded(child: _accuracyStat(pct(acc['within10Pct']), '±%10 içinde')),
                                    const SizedBox(width: 6),
                                    Expanded(child: _accuracyStat(pct(acc['within20Pct']), '±%20 içinde')),
                                    const SizedBox(width: 6),
                                    Expanded(child: _accuracyStat(pct(acc['medianErrorPct']), 'tipik sapma')),
                                  ],
                                ),
                              ],
                              if (fullHint != null) ...[
                                const SizedBox(height: 8),
                                Text(fullHint, style: const TextStyle(fontSize: 11, color: Color(0xFFFDE68A), height: 1.35)),
                              ],
                              if (outliersRemoved != null && outliersRemoved > 0) ...[
                                const SizedBox(height: 8),
                                Text('$outliersRemoved aykırı ilan elendi', style: const TextStyle(fontSize: 10.5, color: Colors.white38)),
                              ],
                            ],
                          ),
                        );
                      },
                    ),

                    const SizedBox(height: 14),
                    // Değerleme raporu (görsel + metin paylaşımı)
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton.icon(
                        onPressed: () {
                          final sampleSize = (prediction?['sampleSize'] as num?)?.toInt() ?? 0;
                          final acc = prediction?['accuracy'] as Map<String, dynamic>?;
                          _showValuationCertificateModal(
                            price: price,
                            lower: lower,
                            upper: upper,
                            accuracyLabel: _accuracyLabel(acc),
                            sampleSize: sampleSize,
                            annualLossPct: (prediction?['annualDepreciationPct'] as num?)?.toDouble(),
                            checklist: ChecklistItem.listFrom(prediction?['checklist']),
                            comparables: (_result?['comparables'] as List<dynamic>?) ?? [],
                          );
                        },
                        icon: const Icon(Icons.description_outlined, size: 20),
                        label: const Text('Piyasa Değerleme Raporu'),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFF59E0B),
                          foregroundColor: Colors.black,
                          padding: const EdgeInsets.symmetric(vertical: 13),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          textStyle: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildEkspertizCard() {
    final originalCount = _panelStates.values.where((s) => s == 'original').length;
    final localCount = _panelStates.values.where((s) => s == 'local').length;
    final paintedCount = _panelStates.values.where((s) => s == 'painted').length;
    final replacedCount = _panelStates.values.where((s) => s == 'replaced').length;

    final String statusTitle;
    final Color statusColor;
    if (_condition == 'damaged') {
      statusTitle = 'Ağır hasar kaydı';
      statusColor = const Color(0xFFEF4444);
    } else if (_condition == 'painted' || localCount > 0 || paintedCount > 0 || replacedCount > 0) {
      statusTitle = replacedCount > 0 ? 'Boyalı / Değişenli' : 'Boyalı';
      statusColor = const Color(0xFFF59E0B);
    } else {
      statusTitle = 'Hatasız / Orijinal';
      statusColor = const Color(0xFF10B981);
    }

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.car_crash_outlined, size: 20, color: Color(0xFF38BDF8)),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'Ekspertiz & Hasar Seçici',
                    style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5),
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: statusColor.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: statusColor.withValues(alpha: 0.3)),
                  ),
                  child: Text(
                    statusTitle,
                    style: TextStyle(
                      color: statusColor,
                      fontSize: 11,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            const Text(
              'Hızlı şablon seçin ya da parça listesinden araca özel boya/değişen durumunu işaretleyin:',
              style: TextStyle(fontSize: 11.5, color: Colors.white54),
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: _presetButton(
                    title: 'Hatasız',
                    subtitle: '0 Boya / Değişen',
                    active: _condition == 'clean',
                    activeColor: const Color(0xFF10B981),
                    onTap: () => _setPresetCondition('clean'),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: _presetButton(
                    title: 'Boyalı / Değişen',
                    subtitle: 'Boya ya da parça değişimi',
                    active: _condition == 'painted',
                    activeColor: const Color(0xFFF59E0B),
                    onTap: () => _setPresetCondition('painted'),
                  ),
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: _presetButton(
                    title: 'Ağır hasar',
                    subtitle: 'Pert / ağır hasar kaydı',
                    active: _condition == 'damaged',
                    activeColor: const Color(0xFFEF4444),
                    onTap: () => _setPresetCondition('damaged'),
                  ),
                ),
              ],
            ),
            if (_condition != 'clean' && localCount + paintedCount + replacedCount == 0) ...[
              const SizedBox(height: 10),
              InkWell(
                onTap: () => setState(() => _showPanelDetails = true),
                borderRadius: BorderRadius.circular(8),
                child: Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0x14F59E0B),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: const Color(0x33F59E0B)),
                  ),
                  child: const Text(
                    'Kaç parçanın değişen, boyalı ya da lokal boyalı olduğunu parça şemasında işaretlersen tahmin daha isabetli '
                    'olur. İşaretlemezsen bu modeldeki boyalı ilanların ortalama adedi varsayılır.',
                    style: TextStyle(fontSize: 11.5, color: Color(0xFFFDE68A), height: 1.35),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 12),
            InkWell(
              onTap: () => setState(() => _showPanelDetails = !_showPanelDetails),
              borderRadius: BorderRadius.circular(8),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(
                  children: [
                    Icon(
                      _showPanelDetails ? Icons.expand_less : Icons.tune,
                      size: 16,
                      color: Colors.white70,
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        _showPanelDetails
                            ? 'Kaporta parçalarını gizle'
                            : 'Parça bazlı ekspertiz düzenle (11 Parça)',
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFF38BDF8),
                        ),
                      ),
                    ),
                    Flexible(
                      child: Text(
                        '$originalCount Orijinal • $localCount Lokal • $paintedCount Boyalı • $replacedCount Değişen',
                        textAlign: TextAlign.end,
                        softWrap: true,
                        style: const TextStyle(fontSize: 10.5, color: Colors.white38),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            if (_showPanelDetails) ...[
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.03),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Dokunarak durumu değiştirin: Orijinal (yeşil) → Lokal boyalı (mavi) → Boyalı (turuncu) → Değişen (kırmızı)',
                      style: TextStyle(fontSize: 10.5, color: Colors.white54),
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 6,
                      runSpacing: 6,
                      children: _panelStates.entries.map((entry) {
                        final name = _panelNames[entry.key] ?? entry.key;
                        final status = entry.value;
                        final Color bg;
                        final Color fg;
                        final String tag;
                        if (status == 'replaced') {
                          bg = const Color(0x33EF4444);
                          fg = const Color(0xFFFCA5A5);
                          tag = 'Değişen';
                        } else if (status == 'painted') {
                          bg = const Color(0x33F59E0B);
                          fg = const Color(0xFFFDE68A);
                          tag = 'Boyalı';
                        } else if (status == 'local') {
                          bg = const Color(0x3338BDF8);
                          fg = const Color(0xFF7DD3FC);
                          tag = 'Lokal';
                        } else {
                          bg = const Color(0x1A10B981);
                          fg = const Color(0xFF6EE7B7);
                          tag = 'Orijinal';
                        }

                        return InkWell(
                          onTap: () => _cyclePanel(entry.key),
                          borderRadius: BorderRadius.circular(6),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
                            decoration: BoxDecoration(
                              color: bg,
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(color: fg.withValues(alpha: 0.3)),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(name, style: const TextStyle(fontSize: 11, color: Colors.white)),
                                const SizedBox(width: 4),
                                Text(
                                  tag,
                                  style: TextStyle(
                                    fontSize: 9.5,
                                    fontWeight: FontWeight.bold,
                                    color: fg,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }).toList(),
                    ),
                    const SizedBox(height: 14),
                    const Divider(height: 1, color: Colors.white12),
                    const SizedBox(height: 12),
                    // Araç şablonu: bölgelerden çıkan oklar parça adlarına gider (web'deki şemayla aynı).
                    const Center(
                      child: Text(
                        'Araç şablonu: bölgeye ya da yazıya dokunarak durumu değiştir',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 10.5, color: Colors.white54),
                      ),
                    ),
                    const SizedBox(height: 10),
                    CarPartsDiagram(states: _panelStates, names: _panelNames, onToggle: _cyclePanel),
                  ],
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  /// Tek satıra sığmayan metni kesmeden küçülten satır (açılır kutunun seçili değeri için).
  Widget _fitLine(String text) => Align(
        alignment: AlignmentDirectional.centerStart,
        child: FittedBox(
          fit: BoxFit.scaleDown,
          alignment: AlignmentDirectional.centerStart,
          child: Text(text, maxLines: 1, softWrap: false),
        ),
      );

  Widget _presetButton({
    required String title,
    required String subtitle,
    required bool active,
    required Color activeColor,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(8),
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 6),
        decoration: BoxDecoration(
          color: active ? activeColor.withValues(alpha: 0.15) : Colors.white.withValues(alpha: 0.03),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: active ? activeColor : Colors.white.withValues(alpha: 0.08),
            width: active ? 1.5 : 1,
          ),
        ),
        child: Column(
          children: [
            Text(
              title,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.bold,
                color: active ? activeColor : Colors.white70,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              subtitle,
              style: TextStyle(
                fontSize: 9.5,
                color: active ? activeColor.withValues(alpha: 0.8) : Colors.white38,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _accuracyStat(String value, String label) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 7, horizontal: 4),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Column(
        children: [
          Text(value, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: Colors.white)),
          const SizedBox(height: 2),
          Text(label, textAlign: TextAlign.center, style: const TextStyle(fontSize: 10.5, color: Colors.white54)),
        ],
      ),
    );
  }

  /// Rapor ve metin paylaşımı için tek satır: "Yüksek isabet (testte ±%10 içinde: %61)".
  String _accuracyLabel(Map<String, dynamic>? acc) {
    if (acc == null) return 'İsabet ölçülemedi';
    final within = (acc['within10Pct'] as num?)?.toInt();
    final label = acc['label']?.toString() ?? 'İsabet';
    return within == null ? label : '$label (testte ±%10 içinde: %$within)';
  }

  Widget _certRow(String label, String value, {bool isBold = false, Color? valueColor}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2.5),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(fontSize: 12, color: Colors.white60)),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: TextStyle(
                fontSize: 12,
                fontWeight: isBold ? FontWeight.bold : FontWeight.w600,
                color: valueColor ?? Colors.white,
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _showValuationCertificateModal({
    required int price,
    int? lower,
    int? upper,
    required String accuracyLabel,
    required int sampleSize,
    double? annualLossPct,
    List<ChecklistItem> checklist = const [],
    List<dynamic> comparables = const [],
  }) {
    final now = DateTime.now();
    final reportId = 'OTP-${now.year}-${(now.millisecondsSinceEpoch % 900000 + 100000)}';
    final issueDate = DateFormat('dd.MM.yyyy • HH:mm').format(now);

    final brandStr = _brand.text.trim().isEmpty ? 'Araç' : _brand.text.trim();
    final modelStr = _model.text.trim().isEmpty ? 'Model' : _model.text.trim();
    final yearStr = _year.text.trim().isEmpty ? '2022' : _year.text.trim();
    final kmVal = int.tryParse(_mileage.text.replaceAll(RegExp(r'\D'), '')) ?? 0;
    final kmStr = '${_money.format(kmVal)} km';

    // Parça şeması 'replaced' yazar (eskiden 'changed' aranıyordu, değişen parça hiç sayılmıyordu). Değişen parça "boyalı/değişen"
    // sınıfıdır; "ağır hasar kaydı" ayrı bir beyandır, parça sayısından çıkarılmaz.
    final paintedCount = _panelStates.values.where((s) => s == 'painted').length;
    final localCount = _panelStates.values.where((s) => s == 'local').length;
    final changedCount = _panelStates.values.where((s) => s == 'replaced').length;
    final partsNote = changedCount + paintedCount + localCount > 0
        ? ' (${[
            if (changedCount > 0) '$changedCount değişen',
            if (paintedCount > 0) '$paintedCount boyalı',
            if (localCount > 0) '$localCount lokal boyalı',
          ].join(', ')})'
        : '';
    final String conditionSummary;
    final Color conditionColor;
    if (_condition == 'damaged') {
      conditionSummary = 'Ağır hasar kaydı (beyan)$partsNote';
      conditionColor = const Color(0xFFEF4444);
    } else if (changedCount > 0) {
      conditionSummary = 'Boyalı / Değişenli$partsNote';
      conditionColor = const Color(0xFFF59E0B);
    } else if (paintedCount + localCount > 0) {
      conditionSummary = 'Boyalı$partsNote';
      conditionColor = const Color(0xFFF59E0B);
    } else if (_condition == 'painted') {
      conditionSummary = 'Boyalı / değişen var (beyan)';
      conditionColor = const Color(0xFFF59E0B);
    } else {
      conditionSummary = 'Hatasız / orijinal (beyan)';
      conditionColor = const Color(0xFF10B981);
    }

    final advisory = findMobileModelAdvisory(brandStr, modelStr);

    showModalBottomSheet(
      context: context,
      useSafeArea: true,
      isScrollControlled: true,
      backgroundColor: const Color(0xFF0F172A),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return DraggableScrollableSheet(
          initialChildSize: 0.90,
          minChildSize: 0.5,
          maxChildSize: 0.95,
          expand: false,
          builder: (sheetContext, scrollController) {
            return Column(
              children: [
                const SizedBox(height: 10),
                Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: Colors.white24,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Row(
                        children: [
                          Icon(Icons.verified_user_outlined, color: Color(0xFFF59E0B), size: 20),
                          SizedBox(width: 8),
                          Text(
                            'OtoPiyasa AI Piyasa Raporu',
                            style: TextStyle(fontWeight: FontWeight.bold, fontSize: 15, color: Colors.white),
                          ),
                        ],
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                        decoration: BoxDecoration(
                          color: const Color(0xFF10B981).withValues(alpha: 0.15),
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: const Color(0xFF10B981).withValues(alpha: 0.4)),
                        ),
                        child: const Text(
                          'ÜCRETSİZ RAPOR',
                          style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.bold, color: Color(0xFF10B981)),
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close, color: Colors.white54, size: 20),
                        onPressed: () => Navigator.pop(ctx),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1, color: Colors.white12),
                Expanded(
                  child: ListView(
                    controller: scrollController,
                    padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + sheetBottomInset(sheetContext)),
                    children: [
                      // BÖLÜM 1: RAPOR KARTI (RepaintBoundary ile görseli paylaşılabilir)
                      RepaintBoundary(
                        key: _certificateKey,
                        child: Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: const Color(0xFF0F172A),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.7), width: 1.8),
                            boxShadow: [
                              BoxShadow(
                                color: Colors.black.withValues(alpha: 0.5),
                                blurRadius: 16,
                                offset: const Offset(0, 6),
                              ),
                            ],
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              // Üst Başlık & Logo & Dijital Onay Rozeti
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Container(
                                    padding: const EdgeInsets.all(8),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFF59E0B).withValues(alpha: 0.15),
                                      shape: BoxShape.circle,
                                    ),
                                    child: const Icon(Icons.shield, color: Color(0xFFF59E0B), size: 22),
                                  ),
                                  const SizedBox(width: 10),
                                  const Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          'OTOPIYASA AI',
                                          style: TextStyle(
                                            fontSize: 14,
                                            fontWeight: FontWeight.w900,
                                            color: Color(0xFFF59E0B),
                                            letterSpacing: 1.1,
                                          ),
                                        ),
                                        Text(
                                          'ALGORİTMİK PİYASA DEĞERLEME RAPORU',
                                          style: TextStyle(
                                            fontSize: 9.5,
                                            fontWeight: FontWeight.bold,
                                            color: Colors.white70,
                                            letterSpacing: 0.5,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFF10B981).withValues(alpha: 0.15),
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(color: const Color(0xFF10B981).withValues(alpha: 0.4)),
                                    ),
                                    child: const Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(Icons.check_circle, size: 10, color: Color(0xFF10B981)),
                                        SizedBox(width: 4),
                                        Text(
                                          'ALGORİTMİK TAHMİN',
                                          style: TextStyle(fontSize: 8.5, fontWeight: FontWeight.bold, color: Color(0xFF10B981)),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              Container(height: 1, color: const Color(0xFFF59E0B).withValues(alpha: 0.3)),
                              const SizedBox(height: 10),

                              // Rapor bilgileri
                              Row(
                                children: [
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        const Text('RAPOR NO', style: TextStyle(fontSize: 9, color: Colors.white38, fontWeight: FontWeight.bold)),
                                        Text(reportId, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.white)),
                                      ],
                                    ),
                                  ),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.end,
                                      children: [
                                        const Text('DÜZENLEME TARİHİ', style: TextStyle(fontSize: 9, color: Colors.white38, fontWeight: FontWeight.bold)),
                                        Text(issueDate, style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, color: Colors.white70)),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),

                              // Araç ve Beyan Detayları
                              Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.03),
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
                                ),
                                child: Column(
                                  children: [
                                    _certRow('Araç', '$yearStr $brandStr $modelStr', isBold: true),
                                    _certRow('Kilometre', kmStr),
                                    _certRow('Kondisyon (Beyan)', conditionSummary, valueColor: conditionColor),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 12),

                              // Tahmini değer bloğu + rozet
                              Container(
                                padding: const EdgeInsets.all(14),
                                decoration: BoxDecoration(
                                  gradient: LinearGradient(
                                    colors: [
                                      const Color(0xFFF59E0B).withValues(alpha: 0.12),
                                      const Color(0xFF1E293B),
                                    ],
                                    begin: Alignment.topLeft,
                                    end: Alignment.bottomRight,
                                  ),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.4)),
                                ),
                                child: Row(
                                  children: [
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          const Text(
                                            'TAHMİNİ PİYASA DEĞERİ',
                                            style: TextStyle(
                                              fontSize: 10,
                                              fontWeight: FontWeight.bold,
                                              color: Color(0xFFF59E0B),
                                              letterSpacing: 1.0,
                                            ),
                                          ),
                                          const SizedBox(height: 2),
                                          Text(
                                            '${_money.format(price)} ₺',
                                            style: const TextStyle(
                                              fontSize: 24,
                                              fontWeight: FontWeight.w900,
                                              color: Colors.white,
                                            ),
                                          ),
                                          if (lower != null && upper != null) ...[
                                            const SizedBox(height: 4),
                                            Text(
                                              'Adil Emsal: ${_money.format(lower)} ₺ – ${_money.format(upper)} ₺',
                                              style: const TextStyle(fontSize: 10.5, color: Colors.white60),
                                            ),
                                          ],
                                          const SizedBox(height: 6),
                                          Text(
                                            '$accuracyLabel · $sampleSize emsal ilan',
                                            style: const TextStyle(fontSize: 10.5, fontWeight: FontWeight.bold, color: Color(0xFF10B981)),
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    // Rozet (resmi bir onay değildir)
                                    Transform.rotate(
                                      angle: -0.12,
                                      child: Container(
                                        width: 78,
                                        height: 78,
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          border: Border.all(color: const Color(0xFFF59E0B), width: 2),
                                          color: const Color(0xFF0F172A),
                                          boxShadow: [
                                            BoxShadow(
                                              color: const Color(0xFFF59E0B).withValues(alpha: 0.25),
                                              blurRadius: 8,
                                            ),
                                          ],
                                        ),
                                        child: Column(
                                          mainAxisAlignment: MainAxisAlignment.center,
                                          children: [
                                            const Icon(Icons.verified, size: 14, color: Color(0xFFF59E0B)),
                                            const Text(
                                              'OTOPIYASA AI',
                                              style: TextStyle(fontSize: 7, fontWeight: FontWeight.w900, color: Color(0xFFF59E0B), letterSpacing: 0.5),
                                            ),
                                            const Text(
                                              'PİYASA ANALİZİ',
                                              style: TextStyle(fontSize: 5.5, fontWeight: FontWeight.bold, color: Colors.white70),
                                            ),
                                            Text(
                                              'TAHMİNDİR',
                                              style: TextStyle(fontSize: 5.5, fontWeight: FontWeight.w900, color: Colors.greenAccent.shade400),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 12),

                              // Yasal Sorumluluk Reddi & Doğrulama Dipnotu
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Icon(Icons.shield_outlined, size: 13, color: Colors.white38),
                                  const SizedBox(width: 6),
                                  Expanded(
                                    child: Text(
                                      'Yasal Bilgilendirme: Bu rapor fiziki araç muayenesi veya TSE onaylı ekspertiz raporu yerine geçmez. Kullanıcının beyan ettiği verilere dayanarak, ilan sitelerinden toplanan veriler ve regresyon modeli üzerinden üretilmiş algoritmik bir piyasa fiyat rehberidir; resmi bir belge değildir.',
                                      style: const TextStyle(fontSize: 8.5, color: Colors.white38, height: 1.3),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),

                      const SizedBox(height: 16),

                      // BÖLÜM 2: PAZARDAKİ EN YAKIN EMSAL İLANLAR
                      if (comparables.isNotEmpty) ...[
                        Container(
                          padding: const EdgeInsets.all(14),
                          decoration: BoxDecoration(
                            color: Colors.white.withValues(alpha: 0.03),
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                children: [
                                  const Text(
                                    'Bölüm 2: En Yakın Emsal İlanlar',
                                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFFF59E0B)),
                                  ),
                                  Text(
                                    '${comparables.length} Emsal',
                                    style: const TextStyle(fontSize: 10.5, color: Colors.white54),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 4),
                              const Text(
                                'İlan sitelerinden toplanan en yakın benzer ilanlar:',
                                style: TextStyle(fontSize: 10.5, color: Colors.white38),
                              ),
                              const SizedBox(height: 10),
                              ...comparables.take(5).map((c) {
                                final comp = c as Map<String, dynamic>;
                                final cTitle = comp['title']?.toString() ?? '$brandStr $modelStr';
                                final cYear = comp['year']?.toString() ?? yearStr;
                                final cKm = (comp['mileage'] as num?)?.toInt() ?? 0;
                                final cPrice = (comp['price'] as num?)?.toInt() ?? 0;
                                return Padding(
                                  padding: const EdgeInsets.symmetric(vertical: 4),
                                  child: Container(
                                    padding: const EdgeInsets.all(8),
                                    decoration: BoxDecoration(
                                      color: Colors.black.withValues(alpha: 0.2),
                                      borderRadius: BorderRadius.circular(8),
                                      border: Border.all(color: Colors.white.withValues(alpha: 0.05)),
                                    ),
                                    child: Row(
                                      children: [
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                cTitle,
                                                style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Colors.white),
                                              ),
                                              Text(
                                                '$cYear • ${_money.format(cKm)} km',
                                                style: const TextStyle(fontSize: 10, color: Colors.white54),
                                              ),
                                            ],
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Text(
                                          '${_money.format(cPrice)} ₺',
                                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFFFBBF24)),
                                        ),
                                      ],
                                    ),
                                  ),
                                );
                              }),
                            ],
                          ),
                        ),
                        const SizedBox(height: 16),
                      ],

                      // BÖLÜM 3: 12 AYLIK DEĞER KAYBI & ALIM ÖNCESİ KONTROL REHBERİ
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: Colors.white.withValues(alpha: 0.03),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: Colors.white.withValues(alpha: 0.08)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Bölüm 3: Değer Kaybı & Kontrol Rehberi',
                              style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Color(0xFFF59E0B)),
                            ),
                            const SizedBox(height: 8),

                            // Küratörlü Tavsiye (Varsa)
                            if (advisory != null) ...[
                              Container(
                                padding: const EdgeInsets.all(10),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFF59E0B).withValues(alpha: 0.1),
                                  borderRadius: BorderRadius.circular(10),
                                  border: Border.all(color: const Color(0xFFF59E0B).withValues(alpha: 0.3)),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            'Satın Alım Tavsiyesi (${advisory.title})',
                                            style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFFF59E0B)),
                                          ),
                                        ),
                                      ],
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      advisory.advice,
                                      style: const TextStyle(fontSize: 10.5, color: Colors.white70, height: 1.3),
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      'Öncelikli Kontrol: ${advisory.checkItem}',
                                      style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.white),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 10),
                            ],

                            // Değer projeksiyonu: modelin ilanlardaki pratikte yıllık kaybından (Değer Kaybı ekranıyla aynı hesap).
                            // Eskiden her araç için sabit %1,5 / %3 / %6 yazılıyordu; oran hesaplanamıyorsa projeksiyon gösterilmez.
                            if (annualLossPct != null && annualLossPct > 0) ...[
                              Text(
                                'Bu model ilanlarda pratikte yılda ortalama %${NumberFormat.decimalPattern('tr_TR').format(annualLossPct)} '
                                'değer kaybediyor (yaşın etkisi + yılda ~15 bin km). Fiyat artışı (enflasyon) hesaba katılmaz.',
                                style: const TextStyle(fontSize: 10.5, color: Colors.white54, height: 1.3),
                              ),
                              const SizedBox(height: 6),
                              Row(
                                children: [
                                  Expanded(child: _depreciationBox('Bugün', price)),
                                  for (final months in const [3, 6, 12]) ...[
                                    const SizedBox(width: 4),
                                    Expanded(
                                      child: _depreciationBox(
                                        '$months Ay',
                                        (price * math.pow(1 - annualLossPct / 100, months / 12)).round(),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ] else
                              const Text(
                                'Bu model için değer kaybını hesaplayacak kadar ilan yok; projeksiyon gösterilmiyor.',
                                style: TextStyle(fontSize: 10.5, color: Colors.white54, height: 1.3),
                              ),
                            const SizedBox(height: 12),

                            // Satıcıya / eksperde sorulacaklar: formdaki beyana göre (sunucu üretir, ilan sayfasıyla aynı kurallar).
                            // Eskiden her araçta aynı "5 altın soru" vardı.
                            if (checklist.isNotEmpty) ...[
                              const Text(
                                'Bu aracı alırken sorulacaklar:',
                                style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Color(0xFF10B981)),
                              ),
                              const SizedBox(height: 6),
                              BuyerChecklist(items: checklist, showHeader: false, forceDark: true),
                            ],
                          ],
                        ),
                      ),

                      const SizedBox(height: 20),

                      // Paylaşım Butonları
                      ElevatedButton.icon(
                        onPressed: () {
                          _shareCertificateImage(
                            reportId: reportId,
                            brand: brandStr,
                            model: modelStr,
                            price: price,
                          );
                        },
                        icon: const Icon(Icons.image_outlined, size: 20),
                        label: const Text('Rapor Görselini Paylaş (PNG)'),
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFF59E0B),
                          foregroundColor: Colors.black,
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          textStyle: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13.5),
                        ),
                      ),
                      const SizedBox(height: 8),
                      OutlinedButton.icon(
                        onPressed: () {
                          _shareValuationReport(
                            reportId: reportId,
                            issueDate: issueDate,
                            price: price,
                            lower: lower,
                            upper: upper,
                            confidence: accuracyLabel,
                            conditionSummary: conditionSummary,
                          );
                        },
                        icon: const Icon(Icons.text_snippet_outlined, size: 18),
                        label: const Text('Metin Olarak Paylaş'),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white70,
                          side: BorderSide(color: Colors.white.withValues(alpha: 0.2)),
                          padding: const EdgeInsets.symmetric(vertical: 12),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                          textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                        ),
                      ),
                      const SizedBox(height: 16),
                    ],
                  ),
                ),
              ],
            );
          },
        );
      },
    );
  }

  Widget _depreciationBox(String label, int val) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 6, horizontal: 4),
      decoration: BoxDecoration(
        color: Colors.black.withValues(alpha: 0.25),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.white.withValues(alpha: 0.06)),
      ),
      child: Column(
        children: [
          Text(label, style: const TextStyle(fontSize: 9.5, color: Colors.white54)),
          const SizedBox(height: 2),
          Text(
            '${_money.format(val)} ₺',
            style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold, color: Colors.white),
          ),
        ],
      ),
    );
  }

  Future<void> _shareCertificateImage({
    required String reportId,
    required String brand,
    required String model,
    required int price,
  }) async {
    try {
      final boundary = _certificateKey.currentContext?.findRenderObject() as RenderRepaintBoundary?;
      if (boundary == null) {
        throw Exception('Rapor görseli oluşturulamadı.');
      }
      final image = await boundary.toImage(pixelRatio: 3.0);
      final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
      if (byteData == null) {
        throw Exception('Görsel verisi dönüştürülemedi.');
      }
      final pngBytes = byteData.buffer.asUint8List();
      final tempDir = Directory.systemTemp;
      final file = File('${tempDir.path}/otopiyasa_degerleme_${reportId.toLowerCase()}.png');
      await file.writeAsBytes(pngBytes, flush: true);

      await SharePlus.instance.share(
        ShareParams(
          files: [XFile(file.path)],
          text: '🚗 OtoPiyasa piyasa değerleme raporu (No: $reportId)\n'
              '$brand $model — tahmini ${_money.format(price)} ₺\n'
              'Algoritmik tahmindir, ekspertiz yerine geçmez.\n'
              '🔗 Kendi aracını değerle: https://otopiyasa.app/predict',
          subject: '$brand $model piyasa değerleme raporu - OtoPiyasa',
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Paylaşım hatası: $e')),
        );
      }
    }
  }

  void _shareValuationReport({
    required String reportId,
    required String issueDate,
    required int price,
    int? lower,
    int? upper,
    required String confidence,
    required String conditionSummary,
  }) {
    final text = '''
🚗 OtoPiyasa AI Piyasa Değerleme Raporu
━━━━━━━━━━━━━━━━━━━━
📜 Rapor No: $reportId
📅 Düzenleme Tarihi: $issueDate
━━━━━━━━━━━━━━━━━━━━
📋 Araç: ${_year.text.trim()} ${_brand.text.trim()} ${_model.text.trim()}
🛣️ Kilometre: ${_money.format(int.tryParse(_mileage.text.replaceAll(RegExp(r'\D'), '')) ?? 0)} km
🛠️ Kondisyon (Beyan): $conditionSummary
━━━━━━━━━━━━━━━━━━━━
🎯 Tahmini Piyasa Değeri: ${_money.format(price)} ₺
📊 Tahmin güvenilirliği: $confidence
${lower != null && upper != null ? "💡 Adil Emsal Aralığı: ${_money.format(lower)} ₺ – ${_money.format(upper)} ₺\n" : ""}━━━━━━━━━━━━━━━━━━━━
⚠️ Uyarı: Bu rapor fiziki muayene/TSE ekspertiz yerine geçmez; ilan sitelerinden toplanan verilere dayalı algoritmik bir piyasa fiyat rehberidir, resmi belge değildir.
🔗 Kendi aracını değerle: https://otopiyasa.app/predict''';

    SharePlus.instance.share(
      ShareParams(
        text: text,
        subject: '${_brand.text.trim()} ${_model.text.trim()} piyasa değerleme raporu - OtoPiyasa',
      ),
    );
  }
}
