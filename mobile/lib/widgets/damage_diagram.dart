import 'package:flutter/material.dart';
import 'package:otopiyasa/models/car.dart';
import 'package:otopiyasa/models/damage_report.dart';
import 'package:otopiyasa/theme/app_theme.dart';
import 'package:otopiyasa/utils/tr_text.dart';
import 'package:otopiyasa/widgets/car_panel_map.dart';

/// Hasar / boya durumu (web: DamageDiagram). Yeri bilinen parçalar araç çiziminde kendi durumunun rengini alır ve adıyla etiketlenir;
/// yeri bilinmeyenler (marşpiyel, direk) çizimin altında yazar. Bilgi kaynağın ya da satıcının beyanıdır, tahmin değildir.
class DamageDiagram extends StatelessWidget {
  const DamageDiagram({
    super.key,
    this.paintChange,
    this.damageFlag = false,
    this.damageParts = const [],
    this.partsFromDescription = false,
    this.paintFromDescription = false,
    this.sourceSite = '',
  });

  final String? paintChange;
  final bool damageFlag;
  final List<DamagePart> damageParts;

  /// Parça adları kaynağın şemasından değil satıcının açıklamasından okundu.
  final bool partsFromDescription;

  /// Boya/değişen sayıları da açıklamadan geldi (kaynağın şeması boş ya da işaretlenmemiş).
  final bool paintFromDescription;

  /// Hasar işaretinin anlamı kaynağa göre değişir (bkz. damageRecordLabel); boşsa üye ilanı gibi değerlendirilir.
  final String sourceSite;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final report = parseDamageReport(paintChange);
    final record = damageRecordLabel(damageFlag, sourceSite.isEmpty ? 'user' : sourceSite);
    // Hasar kaydı bildirilmiş ama parça dökümü yazılmamışsa "bilgi yok" demek çelişkidir.
    final recordOnly = report.unknown && damageFlag;
    final badge = recordOnly ? record : damageLevelLabel(report.level);
    final badgeColor = switch (recordOnly ? DamageLevel.heavy : report.level) {
      DamageLevel.original => c.cheap,
      DamageLevel.light => c.fair,
      DamageLevel.moderate => c.accentText,
      DamageLevel.heavy => c.pricey,
      DamageLevel.unknown => c.muted,
    };

    final drawn = <String, ({String name, PanelState state})>{};
    final undrawn = <({String name, PanelState state})>[];
    var affected = 0;
    for (final part in damageParts) {
      final state = panelStateOf(part.state);
      if (state == null || state == PanelState.orijinal) continue;
      affected++;
      final id = panelIdOf(part.name);
      if (id == null) {
        undrawn.add((name: part.name, state: state));
      } else {
        drawn.putIfAbsent(id, () => (name: part.name, state: state));
      }
    }
    final view = fitSideLabels(drawn);
    // "Tamamı boyalı" beyanı her parçayı kapsar; tek tek etiketlenmez.
    final allPainted = !report.unknown && !report.allOriginal && report.affected == 0;
    final states = {
      if (allPainted)
        for (final p in carPanels)
          if (!p.id.endsWith('_ayna')) p.id: PanelState.boyali,
      for (final e in drawn.entries) e.key: e.value.state,
    };
    final missing = report.unknown || (paintFromDescription && !partsFromDescription) ? 0 : (report.affected - affected).clamp(0, 99);
    final counts = [
      (state: PanelState.degisen, count: report.changed, hint: 'Parça sökülüp yenisi takılmış.'),
      (state: PanelState.boyali, count: report.painted, hint: 'Parçanın tamamı yeniden boyanmış.'),
      (state: PanelState.lokal, count: report.localPainted, hint: 'Parçanın küçük bir bölümü boyanmış.'),
    ].where((r) => r.count > 0).toList();

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Dar ekranda (320 px) başlık ile rozet yan yana sığmaz: rozet alta iner.
            SizedBox(
              width: double.infinity,
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 10,
                runSpacing: 8,
                children: [
                  Text('Hasar / boya durumu', style: Theme.of(context).textTheme.titleMedium),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                    decoration: BoxDecoration(color: badgeColor.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(999)),
                    child: Text(badge, style: TextStyle(color: badgeColor, fontSize: 12, fontWeight: FontWeight.w700)),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
              decoration: BoxDecoration(
                color: Theme.of(context).scaffoldBackgroundColor,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: c.border),
              ),
              child: CarPanelMap(
                states: states,
                labels: view.labels,
                viewTop: view.viewTop,
                viewHeight: view.viewHeight,
                tint: report.allOriginal ? const Color(0xFF34D399) : null,
                semanticLabel: 'Araç şeması: $badge'
                    '${view.labels.isEmpty ? '' : '. ${view.labels.map((l) => '${l.name} ${trLower(l.state.label)}').join(', ')}'}',
              ),
            ),
            const SizedBox(height: 14),
            Text(
              recordOnly ? 'Bu araçta ${trLower(record)} bildirilmiş; parça bazlı boya ve değişen ayrıntısı işaretlenmemiş.' : report.summary,
              style: const TextStyle(fontSize: 14.5, height: 1.45),
            ),
            if (counts.isNotEmpty) ...[
              const SizedBox(height: 12),
              Container(
                decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(14), border: Border.all(color: c.border)),
                child: Column(
                  children: [
                    for (var i = 0; i < counts.length; i++) ...[
                      if (i > 0) const Divider(),
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
                        child: Row(
                          children: [
                            PanelSwatch(counts[i].state),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(counts[i].state.label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600)),
                                  Text(counts[i].hint, style: TextStyle(fontSize: 12, height: 1.35, color: c.muted)),
                                ],
                              ),
                            ),
                            const SizedBox(width: 10),
                            Text('${counts[i].count}', style: AppText.num(size: 20, weight: FontWeight.w600, color: panelTextColor(context, counts[i].state))),
                          ],
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
            if (undrawn.isNotEmpty) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final part in undrawn)
                    Semantics(
                      label: '${part.name}, ${trLower(part.state.label)}',
                      excludeSemantics: true,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(9), border: Border.all(color: c.border)),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            PanelSwatch(part.state, size: 12),
                            const SizedBox(width: 7),
                            Flexible(child: Text(part.name, style: const TextStyle(fontSize: 12.5))),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ],
            if (damageFlag) _notice(Icons.warning_amber_rounded, c.pricey, 'Bu araçta ${trLower(record)} bildirilmiş. Satın almadan önce ekspertiz yaptırman önerilir.'),
            if (paintFromDescription || (partsFromDescription && affected > 0))
              _notice(
                Icons.description_outlined,
                c.fair,
                paintFromDescription
                    ? 'Kaynak sitedeki hasar şeması boş ya da işaretlenmemiş; bu bilgi satıcının ilan açıklamasından okundu.'
                    : 'Bu ilanın parça şeması kaynaktan okunmamış; parça adları satıcının ilan açıklamasından okundu.',
              ),
            const SizedBox(height: 12),
            Text(
              'Bilgi ilan sahibinin/kaynak sitenin beyanıdır.${_footnote(missing, affected)}',
              style: TextStyle(fontSize: 12, height: 1.45, color: c.muted),
            ),
          ],
        ),
      ),
    );
  }

  String _footnote(int missing, int affected) {
    if (partsFromDescription) return missing > 0 ? ' Özetteki $missing işlemli parçanın yeri açıklamada yazmıyor; sayılar ilan özetinden.' : '';
    if (paintFromDescription) return ' Parça bazlı yer bilgisi açıklamada olmadığı için yalnızca sayılar gösteriliyor.';
    if (missing > 0) return ' Özetteki $missing işlemli parçanın şemadaki yeri kaynaktan okunamadı; sayılar ilan özetinden.';
    if (affected > 0) return '';
    return damageParts.isNotEmpty
        ? ' Kaynak ${damageParts.length} parçayı tek tek kontrol edip işlem görmüş parça bildirmiyor.'
        : ' Bu ilan için parça bazlı ayrıntı kaynakta bulunmadığından yalnızca sayılar gösteriliyor.';
  }

  Widget _notice(IconData icon, Color color, String text) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.09),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.28)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 18, color: color),
            const SizedBox(width: 10),
            Expanded(child: Text(text, style: TextStyle(fontSize: 13, height: 1.4, color: color))),
          ],
        ),
      );
}
