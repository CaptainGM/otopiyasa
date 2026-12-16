import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:otopiyasa/theme/app_theme.dart';

/// Alt menü öğesi: normal ve seçili simge ile etiket.
typedef AppNavItem = ({IconData icon, IconData selected, String label});

/// Alt menü: kenarlardan içeride duran yuvarlak çubuk, iki yanda ikişer sekme, ortada "Araçlar" düğmesi.
///
/// Yedi sekme yan yana dizilince dar telefonda etiketler küçülüyor ve hiçbiri öne çıkmıyordu. Her gün açılanlar (Keşfet, Karşılaştır,
/// Favoriler, Hesap) çubukta kaldı; tahmin, değer kaybı, analiz ve harita gibi araçlar ortadaki düğmeden açılıyor. Bir araç açıkken
/// ortadaki düğme onun adını ve simgesini gösterir.
class AppBottomNav extends StatelessWidget {
  const AppBottomNav({
    super.key,
    required this.items,
    required this.selected,
    required this.onSelected,
    required this.onTools,
    this.activeTool,
  }) : assert(items.length == 4);

  /// Soldan sağa dört sekme; ortadaki düğme ikinciyle üçüncünün arasına girer.
  final List<AppNavItem> items;

  /// Seçili sekmenin sırası; bir araç açıksa null.
  final int? selected;
  final ValueChanged<int> onSelected;
  final VoidCallback onTools;
  final AppNavItem? activeTool;

  static const _height = 64.0;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    final duration = MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 260);
    // Beş yuva: 0, 1, [araçlar], 3, 4.
    final slot = selected == null ? null : (selected! < 2 ? selected! : selected! + 1);

    return ColoredBox(
      color: Theme.of(context).scaffoldBackgroundColor,
      child: SafeArea(
        top: false,
        minimum: const EdgeInsets.only(bottom: 10),
        child: Container(
          height: _height,
          margin: const EdgeInsets.fromLTRB(12, 6, 12, 0),
          padding: const EdgeInsets.all(5),
          decoration: BoxDecoration(
            color: dark ? const Color(0xFF15181D) : AppTheme.cardLight,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: c.border),
            boxShadow: [BoxShadow(color: Colors.black.withValues(alpha: dark ? 0.45 : 0.08), blurRadius: 18, offset: const Offset(0, 6))],
          ),
          child: Stack(
            children: [
              AnimatedOpacity(
                duration: duration,
                opacity: slot == null ? 0 : 1,
                child: AnimatedAlign(
                  duration: duration,
                  curve: Curves.easeOutCubic,
                  alignment: Alignment(-1 + 2 * (slot ?? 2) / 4, 0),
                  child: FractionallySizedBox(
                    widthFactor: 1 / 5,
                    heightFactor: 1,
                    child: DecoratedBox(
                      decoration: BoxDecoration(color: dark ? const Color(0xFF23272F) : AppTheme.bgLight, borderRadius: BorderRadius.circular(17)),
                    ),
                  ),
                ),
              ),
              Row(
                children: [
                  for (var i = 0; i < 2; i++) Expanded(child: _tab(i)),
                  Expanded(child: _ToolsButton(active: activeTool, onTap: onTools)),
                  for (var i = 2; i < 4; i++) Expanded(child: _tab(i)),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tab(int i) => _NavButton(item: items[i], selected: i == selected, onTap: () => onSelected(i));
}

class _NavButton extends StatelessWidget {
  const _NavButton({required this.item, required this.selected, required this.onTap});

  final AppNavItem item;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    final ink = Theme.of(context).colorScheme.onSurface;
    return _Slot(
      label: item.label,
      selected: selected,
      onTap: onTap,
      color: selected ? ink : c.muted,
      icon: SizedBox(height: 26, child: Icon(selected ? item.selected : item.icon, size: 23, color: selected ? c.accentText : c.muted)),
    );
  }
}

class _ToolsButton extends StatelessWidget {
  const _ToolsButton({required this.active, required this.onTap});

  final AppNavItem? active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = AppColors.of(context);
    return _Slot(
      label: active?.label ?? 'Araçlar',
      semanticLabel: active == null ? 'Araçlar' : 'Araçlar, açık olan: ${active!.label}',
      selected: active != null,
      onTap: () {
        HapticFeedback.selectionClick();
        onTap();
      },
      color: active == null ? c.muted : Theme.of(context).colorScheme.onSurface,
      icon: Container(
        width: 44,
        height: 28,
        decoration: BoxDecoration(color: AppTheme.accent, borderRadius: BorderRadius.circular(10)),
        child: Icon(active?.selected ?? Icons.grid_view_rounded, size: 18, color: AppTheme.accentInk),
      ),
    );
  }
}

class _Slot extends StatelessWidget {
  const _Slot({required this.icon, required this.label, required this.color, required this.selected, required this.onTap, this.semanticLabel});

  final Widget icon;
  final String label;
  final String? semanticLabel;
  final Color color;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
        container: true,
        button: true,
        selected: selected,
        label: semanticLabel ?? label,
        excludeSemantics: true,
        onTap: onTap,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 3),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                SizedBox(height: 28, child: Center(child: icon)),
                const SizedBox(height: 4),
                SizedBox(
                  height: 15,
                  // Büyük yazı ayarında ya da 320 dp ekranda sığmayan etiket küçülür, kesilmez.
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      label,
                      softWrap: false,
                      style: TextStyle(fontSize: 11, height: 1.2, fontWeight: selected ? FontWeight.w700 : FontWeight.w500, color: color),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
}
