import 'package:flutter/material.dart';
import 'package:otopiyasa/models/damage_report.dart';
import 'package:otopiyasa/widgets/car_panel_map.dart';

/// Tahmin formundaki parça seçici: ilan sayfasındaki hasar şemasıyla aynı araç; parçaya ya da adına dokununca durumu değişir.
/// Anahtarlar (hood, f_l_door…) tahmin isteğinin alan adlarıdır, çizimdeki kimliklere burada çevrilir. Etiket yerleri web ile aynıdır
/// (src/lib/car-parts-layout.ts REGIONS).
class CarPartsDiagram extends StatelessWidget {
  const CarPartsDiagram({super.key, required this.states, required this.names, required this.onToggle});

  /// Parça anahtarı → durum: original | local | painted | replaced.
  final Map<String, String> states;

  /// Parça anahtarı → görünen ad.
  final Map<String, String> names;
  final void Function(String key) onToggle;

  @override
  Widget build(BuildContext context) => CarPanelMap(
        semanticLabel: 'Araç parça şeması',
        maxWidth: 420,
        states: {for (final r in _regions) r.panel: carPartState(states[r.key])},
        labels: [for (final r in _regions) PanelLabel(id: r.panel, name: names[r.key] ?? r.key, state: carPartState(states[r.key]), side: r.side, y: r.y)],
        onToggle: (panel) => onToggle(_regions.firstWhere((r) => r.panel == panel).key),
      );
}

PanelState carPartState(String? state) => switch (state) {
      'replaced' => PanelState.degisen,
      'painted' => PanelState.boyali,
      'local' => PanelState.lokal,
      _ => PanelState.orijinal,
    };

const List<({String key, String panel, PanelSide side, double y})> _regions = [
  (key: 'hood', panel: 'kaput', side: PanelSide.top, y: 26),
  (key: 'roof', panel: 'tavan', side: PanelSide.right, y: 222),
  (key: 'trunk', panel: 'bagaj', side: PanelSide.bottom, y: 394),
  (key: 'f_l_fender', panel: 'sol_on_camurluk', side: PanelSide.left, y: 88),
  (key: 'f_l_door', panel: 'sol_on_kapi', side: PanelSide.left, y: 164),
  (key: 'r_l_door', panel: 'sol_arka_kapi', side: PanelSide.left, y: 240),
  (key: 'r_l_fender', panel: 'sol_arka_camurluk', side: PanelSide.left, y: 316),
  (key: 'f_r_fender', panel: 'sag_on_camurluk', side: PanelSide.right, y: 70),
  (key: 'f_r_door', panel: 'sag_on_kapi', side: PanelSide.right, y: 146),
  (key: 'r_r_door', panel: 'sag_arka_kapi', side: PanelSide.right, y: 298),
  (key: 'r_r_fender', panel: 'sag_arka_camurluk', side: PanelSide.right, y: 374),
];

/// Çizimdeki parça anahtarları (parça adlarıyla tutarlılık denetimi için).
List<String> get carPartsDiagramKeys => [for (final r in _regions) r.key];
