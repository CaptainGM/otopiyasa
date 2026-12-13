import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:otopiyasa/services/api_service.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/widgets/apk_download_dialog.dart';

/// Güncelleme zorunlu mu?
///
/// Sunucu yanıtı CDN'de herkese ortak saklandığı için `forceUpdate` alanı istemciye göre
/// değişemez (bu yüzden sunucu her zaman false gönderir). Karar burada verilir: sunucu
/// `minVersionCode` eşiğini yayınlar, istemci kendi derleme numarasıyla karşılaştırır.
/// Bozuk bir sürüm geri çekilmek istendiğinde sunucuda APP_MIN_VERSION_CODE yükseltilir.
bool isForceUpdateRequired({required int currentVersionCode, required Map<String, dynamic> data}) {
  if (data['forceUpdate'] == true) return true;
  final minCode = (data['minVersionCode'] as num?)?.toInt() ?? 0;
  return minCode > 0 && releaseNumber(currentVersionCode) < minCode;
}

/// Android sürüm kodundan yayın numarasını çıkarır. Flutter, mimariye bölünmüş paketlerde kodu "mimari × 1000 + yayın numarası"
/// yapar (arm64-v8a: 2022, armeabi-v7a: 1022); evrensel pakette yayın numarasının kendisidir (22). Karşılaştırma yayın numarası
/// üzerinden yapılır: ham kodla karşılaştırınca bölünmüş paketi kuran telefon 2022'yi "çok yeni" sanıp sonraki sürümleri (23, 24…)
/// hiç görmüyordu (emülatörde doğrulandı: "Derleme 2022"). Sunucu da bölünmüş paket için ham kod bildirir (bkz. src/lib/app-release.ts
/// packageVersionCode); iki taraf da indirgendiği için her ölçekte doğru çalışır. Yayın numarası 1000'e ulaşırsa gözden geçirilmeli.
int releaseNumber(int androidVersionCode) => androidVersionCode % 1000;

/// Sunucudaki sürüm yüklü olandan yeni mi? (ikisi de yayın numarasına indirgenir)
bool isUpdateAvailable({required int installedCode, required int remoteCode}) =>
    releaseNumber(remoteCode) > releaseNumber(installedCode);

class UpdateService {
  /// Yüklü uygulamanın gerçek sürümü (APK'nın kendisinden okunur, pubspec.yaml version: 1.0.6+7 → 1.0.6 / 7).
  /// Eskiden burada elle yazılmış '1.0.2 / 3' duruyordu ve hiç güncellenmediği için her telefon kendini
  /// 1.0.2 sanıyordu: güncelleme denetimi hep yanlış sonuç veriyordu.
  static PackageInfo? _info;
  static Future<PackageInfo> packageInfo() async => _info ??= await PackageInfo.fromPlatform();

  static bool _dialogShowing = false;

  /// Sunucudaki en son sürümü denetler.
  /// [manual]: Kullanıcı profilden "Güncellemeleri Denetle" butonuna bastıysa true verilir.
  static Future<void> checkUpdate(
    BuildContext context, {
    bool manual = false,
  }) async {
    if (!context.mounted) return;
    // Önceki güncellemeden kalan APK önbellekte yer tutmasın.
    unawaited(cleanupDownloads());

    if (manual) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Güncellemeler denetleniyor…'),
          duration: Duration(seconds: 1),
        ),
      );
    }

    try {
      final info = await packageInfo();
      final currentVersionName = info.version;
      // Ham Android kodu mimari payı taşıyabilir (2022); karşılaştırma yayın numarasıyla yapılır (bkz. releaseNumber).
      final currentVersionCode = releaseNumber(int.tryParse(info.buildNumber) ?? 0);
      final data = await ApiService().checkAppVersion();
      if (!context.mounted) return;

      if (data == null) {
        if (manual) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Güncelleme sunucusuna ulaşılamadı.'),
            ),
          );
        }
        return;
      }

      final remoteCode = (data['versionCode'] as num?)?.toInt() ?? 0;
      final remoteVersion = data['version']?.toString() ?? 'Yeni Sürüm';
      final apkUrl = data['apkUrl']?.toString() ?? '';
      final changelog = data['changelog']?.toString() ?? '';
      final title = data['title']?.toString() ?? 'OtoPiyasa Güncellemesi Hazır!';
      // Zorunluluk istemcide hesaplanır (bkz. isForceUpdateRequired): minVersionCode eşiğinin
      // altındaki sürümler güncelleme ekranında kilitlenir.
      final forceUpdate = isForceUpdateRequired(currentVersionCode: currentVersionCode, data: data);

      if (isUpdateAvailable(installedCode: currentVersionCode, remoteCode: remoteCode)) {
        if (_dialogShowing) return;
        _showUpdateDialog(
          context,
          currentVersionName: currentVersionName,
          remoteVersion: remoteVersion,
          apkUrl: apkUrl,
          changelog: changelog,
          title: title,
          forceUpdate: forceUpdate,
        );
      } else if (manual) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Row(
              children: [
                Icon(Icons.check_circle, color: AppColors.of(context).cheap, size: 20),
                const SizedBox(width: 8),
                Expanded(child: Text('Uygulaman güncel (v$currentVersionName · derleme $currentVersionCode)')),
              ],
            ),
          ),
        );
      }
    } catch (e) {
      if (manual && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Hata oluştu: $e'),
          ),
        );
      }
    }
  }

  static void _showUpdateDialog(
    BuildContext context, {
    required String currentVersionName,
    required String remoteVersion,
    required String apkUrl,
    required String changelog,
    required String title,
    required bool forceUpdate,
  }) {
    _dialogShowing = true;

    showDialog(
      context: context,
      barrierDismissible: !forceUpdate,
      builder: (ctx) {
        // Uygulamanın kendi dili: grafit yüzey, tek vurgu rengi (amber), Archivo başlık. Eskiden mavi-mor
        // geçişli simge ve lacivert pencere uygulamanın geri kalanıyla uyuşmuyordu.
        final c = AppColors.of(ctx);
        final accentText = AppTheme.accentTextFor(Theme.of(ctx).brightness);
        return PopScope(
          canPop: !forceUpdate,
          child: Dialog(
            insetPadding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(20, 22, 20, 14),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                        width: 48,
                        height: 48,
                        decoration: BoxDecoration(
                          color: AppTheme.accent.withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: AppTheme.accent.withValues(alpha: 0.35)),
                        ),
                        child: Icon(Icons.system_update_rounded, color: accentText, size: 26),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(title, style: AppText.display(size: 18, weight: FontWeight.w700)),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text('v$currentVersionName', style: AppText.num(size: 13, color: c.muted)),
                                Icon(Icons.arrow_forward_rounded, size: 14, color: c.muted),
                                Text('v$remoteVersion', style: AppText.num(size: 13, weight: FontWeight.w700, color: accentText)),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 18),
                  Text('YENİLİKLER', style: AppText.eyebrow(ctx)),
                  const SizedBox(height: 8),
                  Container(
                    constraints: const BoxConstraints(maxHeight: 200),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: c.surface2,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: c.border),
                    ),
                    child: SingleChildScrollView(
                      child: Text(
                        changelog.isNotEmpty ? changelog : '• Performans ve kararlılık geliştirmeleri yapıldı.',
                        style: const TextStyle(fontSize: 13.5, height: 1.5),
                      ),
                    ),
                  ),
                  const SizedBox(height: 18),
                  FilledButton.icon(
                    onPressed: () async {
                      Navigator.of(ctx).pop();
                      _startDownload(context, apkUrl, remoteVersion);
                    },
                    icon: const Icon(Icons.download_rounded, size: 20),
                    label: const Text('Şimdi güncelle'),
                  ),
                  if (forceUpdate) ...[
                    const SizedBox(height: 10),
                    Text(
                      'Bu sürüm artık desteklenmiyor; devam etmek için güncellemen gerekiyor.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 12.5, color: c.muted),
                    ),
                    const SizedBox(height: 4),
                  ] else ...[
                    const SizedBox(height: 4),
                    TextButton(
                      onPressed: () => Navigator.of(ctx).pop(),
                      style: TextButton.styleFrom(foregroundColor: c.muted),
                      child: const Text('Daha sonra'),
                    ),
                  ],
                ],
              ),
            ),
          ),
        );
      },
    ).then((_) {
      _dialogShowing = false;
    });
  }

  /// Güncellemeyi uygulamanın içinde indirir (ilerleme çubuğuyla) ve bitince sistem yükleyicisini açar. Android dışında ya da
  /// uygulama içi indirme kurulamıyorsa tarayıcıya düşer. Eskiden APK doğrudan Chrome'a bırakılıyordu: Chrome indirme sonrası
  /// güvenlik denetiminde "İndiriliyor…"da (23,29 / 23,29 MB) takılı kalabiliyor, kullanıcı güncellemeyi hiç yükleyemiyordu.
  static Future<void> _startDownload(BuildContext context, String apkUrl, String version) async {
    final uri = Uri.tryParse(apkUrl);
    if (uri == null || !uri.hasScheme) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Geçersiz indirme bağlantısı.'),
          ),
        );
      }
      return;
    }
    if (!Platform.isAndroid) {
      await _openInBrowser(context, uri);
      return;
    }
    if (!context.mounted) return;
    _downloadActive = true;
    try {
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (_) => ApkDownloadDialog(apkUrl: uri, version: version, onBrowserFallback: () => _openInBrowser(context, uri)),
      );
    } finally {
      _downloadActive = false;
    }
  }

  /// İndirme penceresi açıkken indirilen dosya silinmesin (kullanıcı "Yükle"ye yeniden dokunabilir).
  static bool _downloadActive = false;

  /// Bu sürümden önce indirilmiş ve yüklenmiş/yarım kalmış güncelleme dosyasını siler (önbellek şişmesin).
  static Future<void> cleanupDownloads() async {
    if (_downloadActive) return;
    try {
      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/${ApkDownloadDialog.fileName}');
      if (await file.exists()) await file.delete();
    } catch (_) {
      // temizlik başarısızsa sorun değil: dosya sistem tarafından da silinir
    }
  }

  static Future<void> _openInBrowser(BuildContext context, Uri uri) async {
    try {
      final launched = await launchUrl(
        uri,
        mode: LaunchMode.externalApplication,
      );

      if (launched && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Row(
              children: [
                Icon(Icons.file_download, color: Colors.white, size: 22),
                SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'İndirme başlatıldı! Bildirim çubuğundan tamamlandığında dokunup güncelleyebilirsiniz.',
                    style: TextStyle(fontSize: 13),
                  ),
                ),
              ],
            ),
            duration: Duration(seconds: 5),
          ),
        );
      } else if (!launched && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('İndirme başlatılamadı. Tarayıcıda açmayı deneyin.'),
          ),
        );
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('İndirme hatası: $e'),
          ),
        );
      }
    }
  }
}
