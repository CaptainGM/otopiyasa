import 'package:flutter/material.dart';
import 'package:otopiyasa/theme/app_theme.dart';

/// Alt menü öğesi: normal ve seçili simge ile etiket.
typedef AppNavItem = ({IconData icon, IconData selected, String label});

/// Yedi sekmeli alt menü (web'deki MobileBottomNav ile aynı sekmeler).
///
/// Material NavigationBar yedi sekmede etiketleri 9,5 px'e sıkıştırmak zorunda kalıyordu ve iki kelimelik
/// etiketi ("Değer Kaybı") satıra bölemiyordu. Burada tek kelimelik etiketler 11 px, sığmazsa yalnızca o etiket
/// biraz küçülür (kesilmez, ortadan bölünmez); iki kelimelik etiket web'deki gibi iki satıra iner.
class AppBottomNav extends StatelessWidget {
  const AppBottomNav({super.key, required this.items, required this.selectedIndex, required this.onSelected});

  final List<AppNavItem> items;
  final int selectedIndex;
  final ValueChanged<int> onSelected;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final c = AppColors.of(context);
    final isDark = theme.brightness == Brightness.dark;
    final localizations = MaterialLocalizations.of(context);
    return Material(
      color: isDark ? AppTheme.bgSoft : AppTheme.cardLight,
      child: DecoratedBox(
        decoration: BoxDecoration(border: Border(top: BorderSide(color: c.border))),
        child: SafeArea(
          top: false,
          child: SizedBox(
            height: 66,
            child: Row(
              children: [
                for (var i = 0; i < items.length; i++)
                  Expanded(
                    child: _NavButton(
                      item: items[i],
                      selected: i == selectedIndex,
                      semanticLabel: '${items[i].label}, ${localizations.tabLabel(tabIndex: i + 1, tabCount: items.length)}',
                      onTap: () => onSelected(i),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _NavButton extends StatelessWidget {
  const _NavButton({required this.item, required this.selected, required this.semanticLabel, required this.onTap});

  final AppNavItem item;
  final bool selected;
  final String semanticLabel;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final c = AppColors.of(context);
    final isDark = theme.brightness == Brightness.dark;
    final accentText = AppTheme.accentTextFor(theme.brightness);
    final textColor = theme.colorScheme.onSurface;
    // İki kelimelik etiket alt alta: "Değer\nKaybı".
    final label = item.label.contains(' ') ? item.label.replaceFirst(' ', '\n') : item.label;

    return Semantics(
      container: true,
      button: true,
      selected: selected,
      label: semanticLabel,
      excludeSemantics: true,
      child: InkResponse(
        onTap: onTap,
        containedInkWell: true,
        highlightShape: BoxShape.rectangle,
        splashColor: AppTheme.accent.withValues(alpha: 0.10),
        highlightColor: Colors.transparent,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(2, 7, 2, 4),
          child: Column(
            children: [
              AnimatedContainer(
                duration: const Duration(milliseconds: 220),
                curve: Curves.easeOutCubic,
                width: selected ? 50 : 40,
                height: 28,
                decoration: BoxDecoration(
                  color: selected ? AppTheme.accent.withValues(alpha: isDark ? 0.16 : 0.22) : Colors.transparent,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(selected ? item.selected : item.icon, size: 22, color: selected ? accentText : c.muted),
              ),
              const SizedBox(height: 4),
              Expanded(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.topCenter,
                  child: Text(
                    label,
                    textAlign: TextAlign.center,
                    maxLines: 2,
                    softWrap: false,
                    style: TextStyle(
                      fontSize: 11,
                      height: 1.12,
                      letterSpacing: -0.1,
                      fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                      color: selected ? textColor : c.muted,
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
